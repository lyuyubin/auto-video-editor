import "dotenv/config";
import express from "express";
import cors from "cors";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import ffprobeInstaller from "@ffprobe-installer/ffprobe";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const workspaceDir = path.join(rootDir, "workspace");
const distDir = path.join(rootDir, "dist");
const uploadsDir = path.join(workspaceDir, "uploads");
const jobsDir = path.join(workspaceDir, "jobs");
const outputsDir = path.join(workspaceDir, "outputs");
const imageCacheDir = path.join(workspaceDir, "image-cache");
const voicePreviewDir = path.join(workspaceDir, "voice-previews");
const indexTtsPromptCacheDir = path.join(voicePreviewDir, "indextts-prompts");
const indexTtsLogDir = path.join(workspaceDir, "indextts-logs");
const publicOutputsPath = "/outputs";
const publicVoicePreviewsPath = "/voice-previews";
const app = express();
const port = Number(process.env.PORT || 8787);
const ffmpegPath = ffmpegInstaller.path;
const ffprobePath = ffprobeInstaller.path;

const jobs = new Map();
const indexTtsJobs = new Map();
let indexTtsProcess = null;
let indexTtsStarting = null;

const aspectRatios = {
  "9:16": { width: 1080, height: 1920, label: "竖屏 9:16" },
  "16:9": { width: 1920, height: 1080, label: "横屏 16:9" },
  "1:1": { width: 1080, height: 1080, label: "方形 1:1" }
};

const imageExtensions = new Set([".jpg", ".jpeg", ".png", ".webp", ".bmp"]);
const videoExtensions = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv"]);
const audioExtensions = new Set([".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg", ".opus", ".webm", ".mp4", ".mov", ".aiff", ".aif", ".caf"]);
const voiceExportFormats = {
  mp3: { extension: ".mp3", mime: "audio/mpeg", args: ["-acodec", "libmp3lame", "-b:a", "192k", "-ar", "44100", "-ac", "2"] },
  wav: { extension: ".wav", mime: "audio/wav", args: ["-acodec", "pcm_s16le", "-ar", "44100", "-ac", "2"] },
  m4a: { extension: ".m4a", mime: "audio/mp4", args: ["-acodec", "aac", "-b:a", "192k", "-ar", "44100", "-ac", "2", "-movflags", "+faststart"] },
  flac: { extension: ".flac", mime: "audio/flac", args: ["-acodec", "flac", "-ar", "44100", "-ac", "2"] },
  ogg: { extension: ".ogg", mime: "audio/ogg", args: ["-acodec", "libvorbis", "-q:a", "5", "-ar", "44100", "-ac", "2"] }
};
const textExtensions = new Set([".txt", ".md"]);
const imageMotions = new Set(["still", "left", "right", "zoomIn", "zoomOut"]);
const fontFamilies = new Set([
  "PingFang SC",
  "Source Han Sans SC",
  "Source Han Sans CN",
  "Noto Sans CJK SC",
  "Source Han Serif SC",
  "Source Han Serif CN",
  "Noto Serif CJK SC",
  "思源宋体",
  "思源黑体",
  "Helvetica",
  "Arial",
  "Songti SC",
  "Heiti SC",
  "Kaiti SC",
  "STKaiti",
  "STFangsong",
  "Microsoft YaHei",
  "SimHei",
  "SimSun"
]);

ensureDir(uploadsDir);
ensureDir(jobsDir);
ensureDir(outputsDir);
ensureDir(imageCacheDir);
ensureDir(voicePreviewDir);
ensureDir(indexTtsPromptCacheDir);
ensureDir(indexTtsLogDir);
loadSavedJobs();

app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(publicOutputsPath, express.static(outputsDir));
app.use(publicVoicePreviewsPath, express.static(voicePreviewDir));

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      if (!req.jobId) req.jobId = crypto.randomUUID();
      const dir = path.join(uploadsDir, req.jobId);
      ensureDir(dir);
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeBase = path
        .basename(file.originalname, ext)
        .replace(/[^\p{L}\p{N}._-]+/gu, "-")
        .slice(0, 80);
      cb(null, `${Date.now()}-${crypto.randomBytes(4).toString("hex")}-${safeBase}${ext}`);
    }
  }),
  limits: {
    files: 90,
    fileSize: 750 * 1024 * 1024
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (file.fieldname === "media" && (imageExtensions.has(ext) || videoExtensions.has(ext))) return cb(null, true);
    if (file.fieldname === "music" && audioExtensions.has(ext)) return cb(null, true);
    if (file.fieldname === "voiceAudio" && audioExtensions.has(ext)) return cb(null, true);
    if (file.fieldname === "scriptFile" && textExtensions.has(ext)) return cb(null, true);
    cb(new Error(`不支持的文件类型：${file.originalname}`));
  }
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, ffmpeg: Boolean(ffmpegPath), ffprobe: Boolean(ffprobePath) });
});

app.get("/api/image-providers/status", (_req, res) => {
  res.json(imageProviderStatus());
});

app.get("/api/alignment/status", (_req, res) => {
  res.json(alignmentProviderStatus());
});

app.post("/api/subtitle-refine", async (req, res) => {
  const startedAt = Date.now();
  try {
    const script = String(req.body?.script || "").trim().slice(0, 12000);
    const ratio = aspectRatios[req.body?.aspectRatio] || aspectRatios["9:16"];
    const subtitleSettings = normalizeSubtitleSettings(parseJsonField(req.body?.subtitleSettings, {}));
    const sourcePath = publicVoiceUrlToPath(req.body?.audioUrl);
    if (!script) return res.status(400).json({ error: "请先填写文案，再识别音频校准字幕" });
    if (!sourcePath || !fs.existsSync(sourcePath)) return res.status(400).json({ error: "当前没有可校准的配音音频，请先生成或导入配音" });
    const duration = await probeDuration(sourcePath).catch(() => 0);
    if (duration < 0.1) return res.status(400).json({ error: "当前配音音频为空，无法识别校准字幕" });
    const captions = splitScript(script, ratio, subtitleSettings.fontSize || 32).filter((item) => item.trim() && item.trim() !== " ");
    const alignment = await alignCaptionsWithConfiguredBackend(captions, sourcePath, duration);
    const elapsedSeconds = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
    res.json({
      ok: true,
      method: "识别音频校准字幕",
      statusText: `识别音频校准完成，用时 ${elapsedSeconds} 秒`,
      duration,
      subtitleSegments: alignment.segments,
      audioUrl: req.body?.audioUrl,
      alignmentBackend: alignment.backend,
      matchRatio: alignment.matchRatio,
      elapsedSeconds
    });
  } catch (error) {
    res.status(500).json({ error: error.message || "识别音频校准字幕失败，已有配音仍可试听、导出和创建视频" });
  }
});

app.get("/api/indextts/status", async (_req, res) => {
  res.json(await indexTtsProviderStatus({ probe: true }));
});

app.post("/api/indextts/jobs", upload.single("voiceAudio"), async (req, res) => {
  try {
    const script = String(req.body?.script || "").trim().slice(0, 12000);
    const mode = String(req.body?.mode || "sample") === "full" ? "full" : "sample";
    const ratio = aspectRatios[req.body?.aspectRatio] || aspectRatios["9:16"];
    const subtitleSettings = normalizeSubtitleSettings(parseJsonField(req.body?.subtitleSettings, {}));
    if (!script) return res.status(400).json({ error: "请先填写文案，再生成 IndexTTS 克隆配音" });
    if (!req.file) return res.status(400).json({ error: "请先上传 IndexTTS 音色参考音频" });
    if (!isIndexTtsEnabled()) return res.status(400).json({ error: "IndexTTS 未启用，请先检查 .env 中的 INDEXTTS_ENABLED 和项目路径" });

    const id = req.jobId || crypto.randomUUID();
    const dir = path.join(voicePreviewDir, `indextts-task-${id}`);
    ensureDir(dir);
    const promptPath = path.join(dir, "prompt.wav");
    await normalizePromptAudioForIndexTts(req.file.path, promptPath);
    const stablePromptPath = await cacheIndexTtsPromptAudio(promptPath);
    const captions = splitScript(script, ratio, subtitleSettings.fontSize || 32)
      .filter((item) => item.trim() && item.trim() !== " ");
    const targetCaptions = mode === "sample" ? [makeIndexTtsSampleText(script, captions)] : captions;
    if (!targetCaptions.length) return res.status(400).json({ error: "文案为空，无法生成 IndexTTS 克隆配音" });
    const generationText = mode === "sample" ? targetCaptions[0] : normalizeIndexTtsFullText(script);
    const generationMode = "single";
    const textChunks = [];

    const task = touchIndexTtsJob({
      id,
      mode,
      generationMode,
      status: "queued",
      message: mode === "sample" ? "短试听已排队，只生成文案开头短句" : "完整配音已排队，将优先整段快速生成，完成后按音频真实时长对齐字幕",
      progress: 0,
      currentIndex: 0,
      total: generationMode === "single" ? 1 : Math.max(1, textChunks.length),
      currentText: "",
      startedAt: Date.now(),
      updatedAt: new Date().toISOString(),
      elapsedSeconds: 0,
      estimatedRemainingSeconds: null,
      audioUrl: "",
      duration: 0,
      subtitleSegments: [],
      error: "",
      cancelRequested: false,
      promptPath: stablePromptPath,
      outputPath: path.join(dir, mode === "sample" ? "indextts-sample.mp3" : "indextts-full.mp3"),
      workingDir: dir,
      captions: targetCaptions,
      textChunks,
      generationText,
      fullCaptionCount: captions.length,
      diagnostics: {
        requestedTextChars: captionLength(generationText),
        captionCount: targetCaptions.length,
        fullCaptionCount: captions.length,
        requestedMode: mode,
        plannedGenerationMode: generationMode,
        enginePreference: indexTtsEnginePreference(mode),
        backendPreference: indexTtsBackendPreference()
      }
    });
    indexTtsJobs.set(id, task);
    processIndexTtsJob(id).catch((error) => {
      updateIndexTtsJob(id, {
        status: "failed",
        message: "IndexTTS 生成失败",
        error: readableIndexTtsError(error)
      });
    });
    res.status(202).json(safeIndexTtsJob(task));
  } catch (error) {
    res.status(400).json({ error: error.message || "IndexTTS 任务创建失败" });
  }
});

app.get("/api/indextts/jobs/:id", (req, res) => {
  const task = indexTtsJobs.get(req.params.id);
  if (!task) return res.status(404).json({ error: "IndexTTS 任务不存在" });
  res.json(safeIndexTtsJob(task));
});

app.post("/api/indextts/jobs/:id/cancel", (req, res) => {
  const task = indexTtsJobs.get(req.params.id);
  if (!task) return res.status(404).json({ error: "IndexTTS 任务不存在" });
  const next = updateIndexTtsJob(req.params.id, {
    cancelRequested: true,
    status: task.status === "completed" ? "completed" : "cancelled",
    message: task.status === "completed" ? task.message : "已请求取消，当前段结束后停止"
  });
  res.json(safeIndexTtsJob(next || task));
});

app.post("/api/indextts/import-result", upload.single("voiceAudio"), async (req, res) => {
  try {
    const script = String(req.body?.script || "").trim().slice(0, 12000);
    const ratio = aspectRatios[req.body?.aspectRatio] || aspectRatios["9:16"];
    const subtitleSettings = normalizeSubtitleSettings(parseJsonField(req.body?.subtitleSettings, {}));
    if (!script) return res.status(400).json({ error: "请先填写文案，再导入原版 IndexTTS 生成音频" });
    if (!req.file) return res.status(400).json({ error: "请上传原版 IndexTTS 生成出来的音频文件" });

    const jobId = req.jobId || crypto.randomUUID();
    const importDir = path.join(voicePreviewDir, `indextts-import-${jobId}`);
    ensureDir(importDir);
    const outputPath = path.join(importDir, "indextts-original-result.mp3");
    await normalizeFinalVoiceAudio(req.file.path, outputPath);
    const duration = await probeDuration(outputPath);
    if (duration < 0.1) throw new Error("导入的原版 IndexTTS 音频为空，请重新导出后再上传");
    const captions = splitScript(script, ratio, subtitleSettings.fontSize || 32)
      .filter((item) => item.trim() && item.trim() !== " ");
    if (!captions.length) return res.status(400).json({ error: "文案为空，无法生成字幕时间轴" });
    const fastAlignment = await buildFastSubtitleAlignment(captions, outputPath, duration);

    res.json({
      ok: true,
      provider: "indextts",
      mode: "full",
      method: "原版 IndexTTS 音频导入 + 快速字幕同步",
      statusText: "已导入原版音频，可试听/导出；字幕已快速同步",
      duration,
      subtitleSegments: fastAlignment.segments,
      alignmentBackend: fastAlignment.backend,
      matchRatio: fastAlignment.matchRatio,
      audioUrl: `${publicVoicePreviewsPath}/${path.basename(importDir)}/${path.basename(outputPath)}?v=${Date.now()}`
    });
  } catch (error) {
    res.status(400).json({ error: error.message || "导入原版 IndexTTS 生成音频失败" });
  }
});

app.get("/api/voices", async (_req, res) => {
  try {
    const systemVoices = await getSystemVoices();
    const minimaxEnabled = isMiniMaxEnabled();
    const minimaxVoices = minimaxEnabled ? await getMiniMaxVoices() : [];
    const indexTtsStatus = await indexTtsProviderStatus({ probe: true });
    res.json({
      providers: [
        { id: "system", label: "本机系统配音", enabled: systemVoices.length > 0 },
        {
          id: "external",
          label: "外部配音音频",
          enabled: true,
          note: "上传已授权音频"
        },
        {
          id: "minimax",
          label: "MiniMax 云配音",
          enabled: minimaxEnabled && minimaxVoices.length > 0,
          reserved: true,
          note: minimaxEnabled ? "已启用，可选择云端音色" : "已预留，默认不启用"
        },
        {
          id: "indextts",
          label: indexTtsStatus.isServerMode ? "IndexTTS 云端克隆" : "IndexTTS 本地克隆",
          enabled: indexTtsStatus.enabled && indexTtsStatus.setupReady,
          available: indexTtsStatus.available,
          note: indexTtsStatus.available
            ? "已连接，可上传参考音频克隆配音"
            : indexTtsStatus.setupReady
              ? indexTtsStatus.isServerMode ? "模型已准备，服务器会自动启动服务" : "模型已准备，试听时会自动启动服务"
              : indexTtsStatus.reason || "未启用"
        }
      ],
      voices: [
        ...systemVoices,
        { id: "external-audio", label: "使用上传的配音音频", provider: "external", description: "请上传已授权音频" },
        { id: "indextts-clone", label: "使用参考音频克隆", provider: "indextts", description: "上传已授权音色参考音频" },
        ...minimaxVoices
      ]
    });
  } catch (error) {
    res.status(500).json({ error: error.message || "读取配音失败" });
  }
});

app.post("/api/voice-preview", async (req, res) => {
  try {
    const text = String(req.body?.script || "").trim().slice(0, 12000) || "这是配音试听。";
    const voiceId = String(req.body?.voiceId || "Tingting").trim() || "Tingting";
    if (!fs.existsSync("/usr/bin/say")) return res.status(400).json({ error: "当前电脑找不到系统配音工具 say" });
    const key = crypto.createHash("sha256").update(`${voiceId}\n${text}`).digest("hex").slice(0, 32);
    const aiffPath = path.join(voicePreviewDir, `${key}.aiff`);
    const mp3Path = path.join(voicePreviewDir, `${key}.mp3`);
    let duration = fs.existsSync(mp3Path) ? await probeDuration(mp3Path).catch(() => 0) : 0;
    if (duration < 0.1) {
      await synthesizeSystemVoiceMp3(text, voiceId, aiffPath, mp3Path);
      duration = await probeDuration(mp3Path).catch(() => 0);
    }
    if (duration < 0.1) {
      return res.status(500).json({ error: "系统配音生成了空音频。请换一个系统音色，或改用外部配音音频导入。" });
    }
    res.type("audio/mpeg");
    res.send(fs.readFileSync(mp3Path));
  } catch (error) {
    res.status(500).json({ error: error.message || "配音试听生成失败" });
  }
});

app.post("/api/voice-export", async (req, res) => {
  try {
    const format = String(req.body?.format || "mp3").toLowerCase();
    const config = voiceExportFormats[format];
    if (!config) {
      return res.status(400).json({ error: "不支持的音频格式，请选择 MP3、WAV、M4A、FLAC 或 OGG" });
    }
    const sourcePath = publicVoiceUrlToPath(req.body?.audioUrl);
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      return res.status(400).json({ error: "当前没有可导出的配音音频，请先生成或导入配音" });
    }
    const sourceDuration = await probeDuration(sourcePath).catch(() => 0);
    if (sourceDuration < 0.1) {
      return res.status(400).json({ error: "当前配音音频为空，无法导出，请重新生成配音" });
    }

    const exportId = crypto.randomUUID();
    const exportDir = path.join(voicePreviewDir, `voice-export-${exportId}`);
    ensureDir(exportDir);
    const outputPath = path.join(exportDir, `voiceover${config.extension}`);
    const volume = clampNumber(req.body?.voiceVolume, 0, 200, 100) / 100;
    await exportVoiceAudioFile(sourcePath, outputPath, config, volume);
    const duration = await probeDuration(outputPath).catch(() => sourceDuration);
    const stats = fs.existsSync(outputPath) ? fs.statSync(outputPath) : null;
    if (!stats || stats.size < 800 || duration < 0.1) {
      throw new Error("音频导出后为空，请换一种格式或重新生成配音");
    }
    const url = `${publicVoicePreviewsPath}/${path.basename(exportDir)}/${path.basename(outputPath)}?v=${Date.now()}`;
    res.json({
      ok: true,
      format,
      mime: config.mime,
      filename: `voiceover.${format}`,
      audioUrl: url,
      downloadUrl: url,
      duration,
      size: stats.size
    });
  } catch (error) {
    res.status(500).json({ error: error.message || "导出配音音频失败" });
  }
});

app.post("/api/voice-alignment", upload.single("voiceAudio"), async (req, res) => {
  try {
    const script = String(req.body?.script || "").trim().slice(0, 12000);
    const voiceProvider = String(req.body?.voiceProvider || "system");
    const voiceId = String(req.body?.voiceId || "Tingting").trim() || "Tingting";
    const ratio = aspectRatios[req.body?.aspectRatio] || aspectRatios["9:16"];
    const subtitleSettings = normalizeSubtitleSettings(parseJsonField(req.body?.subtitleSettings, {}));
    const audioSettings = normalizeAudioSettings(parseJsonField(req.body?.audioSettings, {}));
    if (!script) return res.status(400).json({ error: "请先填写文案，再进行字幕配音对齐" });

    if (voiceProvider === "external") {
      if (!req.file) return res.status(400).json({ error: "请上传外部配音音频后再对齐" });
      const jobId = req.jobId || crypto.randomUUID();
      const alignDir = path.join(voicePreviewDir, `external-${jobId}`);
      ensureDir(alignDir);
      const normalizedPath = path.join(alignDir, "external-voice.mp3");
      await processExternalVoiceAudio(req.file.path, normalizedPath, audioSettings);
      const duration = await probeDuration(normalizedPath);
      const captions = splitScript(script, ratio, subtitleSettings.fontSize || 32).filter((item) => item.trim() && item.trim() !== " ");
      const alignment = await buildFastSubtitleAlignment(captions, normalizedPath, duration);
      return res.json({
        ok: true,
        provider: "external",
        method: "外部配音 + 快速字幕同步",
        duration,
        subtitleSegments: alignment.segments,
        audioUrl: `${publicVoicePreviewsPath}/${path.basename(alignDir)}/${path.basename(normalizedPath)}`,
        statusText: "外部配音已可试听/导出；字幕已快速同步",
        alignmentBackend: alignment.backend,
        matchRatio: alignment.matchRatio
      });
    }

    if (voiceProvider === "indextts") {
      if (!req.file) return res.status(400).json({ error: "请先上传 IndexTTS 音色参考音频" });
      const jobId = req.jobId || crypto.randomUUID();
      const alignDir = path.join(voicePreviewDir, `indextts-${jobId}`);
      ensureDir(alignDir);
      const promptPath = path.join(alignDir, "prompt.wav");
      await normalizePromptAudioForIndexTts(req.file.path, promptPath);
      const stablePromptPath = await cacheIndexTtsPromptAudio(promptPath);
      const outputPath = path.join(alignDir, "indextts-aligned.mp3");
      const alignment = await synthesizeAlignedIndexTtsVoice(script, stablePromptPath, alignDir, outputPath, ratio, subtitleSettings);
      const captions = splitScript(script, ratio, subtitleSettings.fontSize || 32).filter((item) => item.trim() && item.trim() !== " ");
      const fastAlignment = await buildFastSubtitleAlignment(captions, outputPath, alignment.duration);
      return res.json({
        ok: true,
        provider: "indextts",
        method: "IndexTTS 克隆配音 + 快速字幕同步",
        duration: alignment.duration,
        subtitleSegments: fastAlignment.segments,
        audioUrl: `${publicVoicePreviewsPath}/${path.basename(alignDir)}/${path.basename(outputPath)}`,
        statusText: "IndexTTS 已生成，可试听/导出；字幕已快速同步",
        alignmentBackend: fastAlignment.backend,
        matchRatio: fastAlignment.matchRatio
      });
    }

    if (voiceProvider !== "system") {
      return res.status(400).json({ error: "当前只支持本机系统配音、外部配音和 IndexTTS 的字幕同步" });
    }

    const key = crypto.createHash("sha256").update(`aligned\n${voiceId}\n${script}\n${ratio.width}x${ratio.height}\n${subtitleSettings.fontSize}`).digest("hex").slice(0, 32);
    const alignDir = path.join(voicePreviewDir, `system-${key}`);
    const outputPath = path.join(voicePreviewDir, `${key}-aligned.mp3`);
    const alignment = await synthesizeAlignedSystemVoice(script, voiceId, alignDir, outputPath, ratio, subtitleSettings);
    res.json({
      ok: true,
      provider: "system",
      method: "逐段配音对齐",
      duration: alignment.duration,
      subtitleSegments: alignment.segments,
      audioUrl: `${publicVoicePreviewsPath}/${path.basename(outputPath)}?v=${key}`,
      statusText: "系统配音已按字幕段逐段对齐"
    });
  } catch (error) {
    res.status(500).json({ error: error.message || "字幕配音对齐失败" });
  }
});

app.get("/api/image-search", async (req, res) => {
  try {
    const query = String(req.query.q || "").trim().slice(0, 80);
    const limit = clampNumber(req.query.limit, 1, 10, 6);
    const mode = String(req.query.mode || "").trim();
    const aspectRatio = String(req.query.aspectRatio || "9:16").trim();
    if (!query) return res.status(400).json({ error: "请先填写文案关键词" });
    const diagnostics = [];
    const images = await searchImages(query, limit, undefined, { fast: mode === "quick", diagnostics, aspectRatio });
    res.json({
      images,
      providers: imageProviderStatus(),
      diagnostics,
      sourceSummary: summarizeImageSources(images)
    });
  } catch (error) {
    res.status(500).json({ error: error.message || "联网找图失败" });
  }
});

app.post("/api/image-scenes", (req, res) => {
  try {
    const script = String(req.body?.script || "").trim();
    const ratio = aspectRatios[req.body?.aspectRatio] || aspectRatios["9:16"];
    const fontSize = clampNumber(req.body?.fontSize, 16, 72, 32);
    if (!script) return res.status(400).json({ error: "请先填写文案，再生成找图任务" });
    res.json({ scenes: buildImageScenes(script, ratio, fontSize) });
  } catch (error) {
    res.status(500).json({ error: error.message || "找图任务生成失败" });
  }
});

app.post("/api/image-imports", async (req, res) => {
  try {
    const target = await parseSafeImageUrl(req.body?.url);
    const convertedPath = await fetchAndConvertImage(target);
    await probeImage(convertedPath);
    res.type("image/jpeg");
    res.setHeader("X-Image-Filename", encodeURIComponent(safeOutputName(req.body?.filename || req.body?.title || "chrome-image", ".jpg")));
    res.send(fs.readFileSync(convertedPath));
  } catch (error) {
    res.status(400).json({ error: error.message || "图片导入失败" });
  }
});

app.post("/api/image-screenshot-capture", async (req, res) => {
  const abortController = new AbortController();
  req.on("close", () => {
    if (!res.writableEnded) abortController.abort();
  });
  try {
    const scenes = Array.isArray(req.body?.scenes) ? req.body.scenes.slice(0, 30) : [];
    const aspectRatio = aspectRatios[req.body?.aspectRatio] || aspectRatios["9:16"];
    if (!scenes.length) return res.status(400).json({ error: "请先生成找图任务" });
    const captures = await captureSceneImagesWithChrome(scenes, aspectRatio, abortController.signal);
    res.json({
      captures,
      importedCount: captures.filter((item) => item.ok).length,
      failedCount: captures.filter((item) => !item.ok).length
    });
  } catch (error) {
    if (abortController.signal.aborted) return;
    res.status(500).json({ error: error.message || "浏览器截图取图失败" });
  }
});

app.get("/api/image-proxy", async (req, res) => {
  try {
    const target = await parseSafeImageUrl(req.query.url);
    const convertedPath = await fetchAndConvertImage(target);
    await probeImage(convertedPath);
    res.type("image/jpeg");
    res.send(fs.readFileSync(convertedPath));
  } catch (error) {
    res.status(400).json({ error: error.message || "图片导入失败" });
  }
});

app.post(
  "/api/jobs",
  upload.fields([
    { name: "media", maxCount: 80 },
    { name: "music", maxCount: 1 },
    { name: "voiceAudio", maxCount: 1 },
    { name: "scriptFile", maxCount: 1 }
  ]),
  async (req, res) => {
    try {
      const jobId = req.jobId || crypto.randomUUID();
      const files = req.files || {};
      const mediaFiles = (files.media || []).map(normalizeUploadFile);
      const musicFile = files.music?.[0] ? normalizeUploadFile(files.music[0]) : null;
      const voiceAudioFile = files.voiceAudio?.[0] ? normalizeUploadFile(files.voiceAudio[0]) : null;
      const scriptFile = files.scriptFile?.[0] ? normalizeUploadFile(files.scriptFile[0]) : null;
      const scriptFromFile = scriptFile ? fs.readFileSync(scriptFile.path, "utf8") : "";
      const script = String(req.body.script || scriptFromFile || "").trim();
      const voiceProvider = String(req.body.voiceProvider || "system");
      const voiceId = String(req.body.voiceId || "");
      const aspectRatio = aspectRatios[req.body.aspectRatio] ? req.body.aspectRatio : "9:16";
      const mediaSettings = normalizeMediaSettings(parseJsonField(req.body.mediaSettings, []), mediaFiles);
      const subtitleSettings = normalizeSubtitleSettings(parseJsonField(req.body.subtitleSettings, {}));
      const audioSettings = normalizeAudioSettings(parseJsonField(req.body.audioSettings, {}));
      const timeline = normalizeTimeline(parseJsonField(req.body.timeline, []), mediaFiles, mediaSettings);
      const subtitleSegments = normalizeSubtitleSegments(parseJsonField(req.body.subtitleSegments, []));
      const indexTtsGenerated = normalizeGeneratedIndexTtsAudio(parseJsonField(req.body.indexttsGenerated, null));

      if (!script) {
        return res.status(400).json({ error: "请填写文案或上传文案文件" });
      }
      if ((voiceProvider === "system" || voiceProvider === "minimax") && !voiceId) {
        return res.status(400).json({ error: "请选择一个配音音色" });
      }
      if (voiceProvider !== "system" && voiceProvider !== "minimax" && voiceProvider !== "external" && voiceProvider !== "indextts") {
        return res.status(400).json({ error: "不支持的配音来源" });
      }
      if (voiceProvider === "external" && !voiceAudioFile) {
        return res.status(400).json({ error: "请上传外部配音音频" });
      }
      if (voiceProvider === "minimax" && !isMiniMaxEnabled()) {
        return res.status(400).json({ error: "MiniMax 仅预留，当前未启用，请使用本机系统配音" });
      }
      if (voiceProvider === "indextts" && !isIndexTtsEnabled()) {
        return res.status(400).json({ error: "IndexTTS 未启用，请先检查 .env 中的 INDEXTTS_ENABLED 和项目路径" });
      }
      if (voiceProvider === "indextts" && !indexTtsGenerated) {
        return res.status(400).json({ error: "请先生成完整配音，或导入原版 IndexTTS 生成音频后再创建视频" });
      }

      const job = {
        id: jobId,
        status: "queued",
        progress: 0,
        message: "任务已创建",
        error: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        script,
        voiceProvider,
        voiceId,
        aspectRatio,
        mediaSettings,
        subtitleSettings,
        audioSettings,
        timeline,
        subtitleSegments,
        mediaFiles,
        musicFile,
        voiceAudioFile,
        indexTtsGenerated,
        outputUrl: null,
        downloadUrl: null
      };

      setJob(job);
      res.status(202).json(safeJob(job));
      processJob(jobId).catch((error) => {
        updateJob(jobId, {
          status: "failed",
          progress: 100,
          message: "生成失败",
          error: error.message || "视频生成失败"
        });
      });
    } catch (error) {
      res.status(400).json({ error: error.message || "创建任务失败" });
    }
  }
);

app.get("/api/jobs/:id", (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: "任务不存在" });
  res.json(safeJob(job));
});

app.get("/api/jobs/:id/download", (req, res) => {
  const job = getJob(req.params.id);
  if (!job || job.status !== "completed" || !job.outputPath || !fs.existsSync(job.outputPath)) {
    return res.status(404).json({ error: "视频尚未生成完成" });
  }
  res.download(job.outputPath, `auto-video-${job.id}.mp4`);
});

if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get(/^(?!\/api\/|\/outputs\/|\/voice-previews\/).*/, (_req, res) => {
    res.sendFile(path.join(distDir, "index.html"));
  });
}

app.use((error, _req, res, _next) => {
  res.status(400).json({ error: error.message || "请求失败" });
});

app.listen(port, "127.0.0.1", () => {
  console.log(`Auto video editor server running at http://127.0.0.1:${port}`);
  if (isIndexTtsEnabled() && indexTtsIsServerMode() && indexTtsAutoStartEnabled()) {
    ensureIndexTtsService().catch((error) => {
      const logPath = path.join(indexTtsLogDir, "indextts.log");
      ensureDir(indexTtsLogDir);
      fs.appendFileSync(logPath, `\n[${new Date().toISOString()}] Server mode startup failed: ${error.message || error}\n`);
      console.warn(`IndexTTS server-mode startup failed: ${error.message || error}`);
    });
  }
});

async function processJob(jobId) {
  const job = getJob(jobId);
  if (!job) throw new Error("任务不存在");
  const jobDir = path.join(jobsDir, jobId);
  ensureDir(jobDir);
  const outputPath = path.join(outputsDir, `${jobId}.mp4`);
  const voicePath = path.join(jobDir, "voice.aiff");
  const voiceMp3Path = path.join(jobDir, "voice.mp3");
  const subtitlesPath = path.join(jobDir, "subtitles.ass");
  const concatListPath = path.join(jobDir, "segments.txt");
  let alignedSubtitleSegments = [];

  updateJob(jobId, { status: "running", progress: 8, message: "正在生成配音" });
  if (job.voiceProvider === "minimax") {
    await synthesizeMiniMax(job.script, job.voiceId, voiceMp3Path);
  } else if (job.voiceProvider === "external") {
    updateJob(jobId, { progress: 12, message: "正在处理并识别外部配音" });
    await processExternalVoiceAudio(job.voiceAudioFile.path, voiceMp3Path, job.audioSettings);
  } else if (job.voiceProvider === "indextts") {
    if (!job.indexTtsGenerated?.audioPath || !fs.existsSync(job.indexTtsGenerated.audioPath)) {
      throw new Error("IndexTTS 完整配音文件不存在，请重新生成完整配音后再创建视频");
    }
    updateJob(jobId, { progress: 12, message: "正在复用已生成的 IndexTTS 克隆配音" });
    fs.copyFileSync(job.indexTtsGenerated.audioPath, voiceMp3Path);
    alignedSubtitleSegments = normalizeSubtitleSegments(job.indexTtsGenerated.subtitleSegments || []);
  } else {
    updateJob(jobId, { progress: 12, message: "正在逐段生成配音并对齐字幕" });
    const alignedVoice = await synthesizeAlignedSystemVoice(job.script, job.voiceId, jobDir, voiceMp3Path, aspectRatios[job.aspectRatio] || aspectRatios["9:16"], job.subtitleSettings);
    alignedSubtitleSegments = alignedVoice.segments;
  }

  updateJob(jobId, { progress: 22, message: "正在分析音频时长" });
  const generatedVoiceDuration = await probeDuration(voiceMp3Path);
  if (generatedVoiceDuration < 0.1) throw new Error("配音生成了空音频。请换一个音色，或上传外部配音音频。");
  const voiceDuration = generatedVoiceDuration;
  const initialDuration = Math.max(voiceDuration + 0.3, Math.max(1, job.timeline.length || job.mediaFiles.length) * 2.5);
  const ratio = aspectRatios[job.aspectRatio] || aspectRatios["9:16"];
  const initialPerSegment = Math.max(initialDuration / Math.max(1, job.timeline.length || job.mediaFiles.length), 1.2);
  const baseTimeline = Array.isArray(job.timeline) && job.timeline.length ? job.timeline : normalizeTimeline([], job.mediaFiles, job.mediaSettings);
  const baseDurations = baseTimeline.map((clip) => clip.duration || segmentDuration(job.mediaFiles[clip.index], clip.setting || job.mediaSettings?.[clip.index], initialPerSegment));
  const timelineDuration = Math.max(voiceDuration + 0.3, baseDurations.reduce((sum, value) => sum + value, 0));
  const timeline = fitTimelineToDuration(baseTimeline, timelineDuration);
  const segmentDurations = timeline.map((clip) => clip.duration || segmentDuration(job.mediaFiles[clip.index], clip.setting || job.mediaSettings?.[clip.index], initialPerSegment));
  if ((job.voiceProvider === "system" || job.voiceProvider === "indextts") && alignedSubtitleSegments.length) {
    writeSubtitleSegments(alignedSubtitleSegments, subtitlesPath, voiceDuration, ratio, job.subtitleSettings);
  } else if (job.voiceProvider === "external") {
    alignedSubtitleSegments = await alignExternalVoiceToScript(job.script, voiceMp3Path, voiceDuration, ratio, job.subtitleSettings);
    writeSubtitleSegments(alignedSubtitleSegments, subtitlesPath, voiceDuration, ratio, job.subtitleSettings);
  } else {
    await writePauseAlignedSubtitles(job.script, voiceMp3Path, subtitlesPath, voiceDuration, ratio, job.subtitleSettings);
  }

  updateJob(jobId, { progress: 32, message: "正在处理素材画面" });
  const segmentPaths = [];
  const visualPath = path.join(jobDir, "visual.mp4");
  if (!timeline.length) {
    updateJob(jobId, { progress: 72, message: "没有素材，正在生成字幕背景画面" });
    await renderBlankVisual(visualPath, timelineDuration, ratio);
  } else {
    for (let index = 0; index < timeline.length; index += 1) {
      const clip = timeline[index];
      const media = job.mediaFiles[clip.index];
      if (!media) throw new Error(`时间线第 ${index + 1} 个素材不存在，请刷新后重新上传素材`);
      const segmentPath = path.join(jobDir, `segment-${String(index).padStart(3, "0")}.mp4`);
      const duration = segmentDurations[index];
      await renderSegment(media, segmentPath, duration, ratio, clip.setting || job.mediaSettings?.[clip.index]);
      segmentPaths.push(segmentPath);
      updateJob(jobId, {
        progress: Math.min(34 + Math.round(((index + 1) / timeline.length) * 38), 72),
        message: `正在处理第 ${index + 1}/${timeline.length} 个素材`
      });
    }

    fs.writeFileSync(concatListPath, segmentPaths.map((item) => `file '${escapeConcatPath(item)}'`).join("\n"));
    updateJob(jobId, { progress: 76, message: "正在拼接镜头" });
    await run(ffmpegPath, ["-y", "-f", "concat", "-safe", "0", "-i", concatListPath, "-c", "copy", visualPath]);
  }

  updateJob(jobId, { progress: 86, message: "正在混音并烧录字幕" });
  await renderFinalVideo({
    visualPath,
    voicePath: voiceMp3Path,
    musicPath: job.musicFile?.path,
    subtitlesPath,
    outputPath,
    duration: timelineDuration,
    audioSettings: job.audioSettings,
    subtitleSettings: job.subtitleSettings
  });

  updateJob(jobId, {
    status: "completed",
    progress: 100,
    message: "视频已生成",
    outputPath,
    outputUrl: `${publicOutputsPath}/${path.basename(outputPath)}`,
    downloadUrl: `/api/jobs/${jobId}/download`
  });
}

async function renderSegment(media, outputPath, duration, ratio, mediaSetting) {
  const ext = path.extname(media.path).toLowerCase();
  const fps = String(videoRenderFps());
  const preset = videoRenderPreset();
  const crf = String(videoRenderCrf());
  const commonVideo = [
    "-vf",
    buildStaticMediaFilter(ratio, mediaSetting),
    "-r",
    fps,
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    preset,
    "-crf",
    crf,
    "-threads",
    "0",
    "-t",
    String(duration),
    outputPath
  ];

  if (imageExtensions.has(ext)) {
    await probeImage(media.path);
    return run(ffmpegPath, [
      "-y",
      "-loop",
      "1",
      "-i",
      media.path,
      "-t",
      String(duration),
      "-vf",
      buildImageFilter(ratio, duration, mediaSetting),
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      preset,
      "-crf",
      crf,
      "-r",
      fps,
      "-threads",
      "0",
      outputPath
    ]);
  }

  if (videoExtensions.has(ext)) {
    const trimStart = clampNumber(mediaSetting?.trimStart, 0, 86400, 0);
    return run(ffmpegPath, ["-y", "-ss", String(trimStart), "-i", media.path, ...commonVideo]);
  }

  throw new Error(`不支持的素材：${media.originalName}`);
}

async function renderBlankVisual(outputPath, duration, ratio) {
  return run(ffmpegPath, [
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=0x151817:s=${ratio.width}x${ratio.height}:r=${videoRenderFps()}`,
    "-t",
    String(duration),
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    videoRenderPreset(),
    "-crf",
    String(videoRenderCrf()),
    "-pix_fmt",
    "yuv420p",
    "-threads",
    "0",
    outputPath
  ]);
}

async function renderFinalVideo({ visualPath, voicePath, musicPath, subtitlesPath, outputPath, duration, audioSettings, subtitleSettings }) {
  const includeSubtitles = subtitleSettings?.exportSubtitles !== false && subtitlesPath && fs.existsSync(subtitlesPath);
  const subtitleArgs = includeSubtitles ? ["-vf", `subtitles=${escapeFilterPath(subtitlesPath)}`] : [];
  const voiceVolume = clampNumber(audioSettings?.voiceVolume, 0, 200, 100) / 100;
  const musicVolume = clampNumber(audioSettings?.musicVolume, 0, 100, 18) / 100;
  if (musicPath) {
    return run(ffmpegPath, [
      "-y",
      "-i",
      visualPath,
      "-i",
      voicePath,
      "-stream_loop",
      "-1",
      "-i",
      musicPath,
      "-filter_complex",
      `[1:a]volume=${voiceVolume}[voice];[2:a]volume=${musicVolume},atrim=0:${duration}[music];[voice][music]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]`,
      "-map",
      "0:v",
      "-map",
      "[aout]",
      ...subtitleArgs,
      "-t",
      String(duration),
      "-c:v",
      "libx264",
      "-preset",
      videoRenderPreset(),
      "-crf",
      String(videoRenderCrf()),
      "-pix_fmt",
      "yuv420p",
      "-threads",
      "0",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-movflags",
      "+faststart",
      outputPath
    ]);
  }

  return run(ffmpegPath, [
    "-y",
    "-i",
    visualPath,
    "-i",
    voicePath,
    "-map",
    "0:v",
    "-map",
    "1:a",
    ...subtitleArgs,
    "-af",
    `volume=${voiceVolume}`,
    "-t",
    String(duration),
    "-c:v",
    "libx264",
    "-preset",
    videoRenderPreset(),
    "-crf",
    String(videoRenderCrf()),
    "-pix_fmt",
    "yuv420p",
    "-threads",
    "0",
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-movflags",
    "+faststart",
    outputPath
  ]);
}

async function synthesizeSystemVoice(text, voiceId, outputPath) {
  const candidates = uniqueList([voiceId, "Tingting", "Meijia", "Sinji", "Samantha"].filter(Boolean));
  const failures = [];
  for (const voice of candidates) {
    try {
      await run("/usr/bin/say", ["-v", voice, "-o", outputPath, text]);
      if (hasAudioPayload(outputPath)) return voice;
      failures.push(`${voice} 生成了空音频`);
    } catch (error) {
      failures.push(`${voice}: ${error.message}`);
    }
  }
  throw new Error(`系统配音没有生成有效声音。请换一个音色，或上传外部配音音频。${failures.slice(0, 2).join("；")}`);
}

async function synthesizeSystemVoiceMp3(text, voiceId, aiffPath, mp3Path) {
  try {
    await synthesizeSystemVoice(text, voiceId, aiffPath);
    await run(ffmpegPath, ["-y", "-i", aiffPath, "-acodec", "libmp3lame", "-ar", "44100", "-ac", "2", mp3Path]);
    const duration = await probeDuration(mp3Path).catch(() => 0);
    if (duration >= 0.1) return;
    throw new Error("本机系统配音导出了空音频");
  } catch (systemError) {
    await synthesizeOnlineFallbackVoice(text, mp3Path, systemError);
  }
}

async function synthesizeAlignedSystemVoice(script, voiceId, workingDir, outputPath, ratio, settings) {
  ensureDir(workingDir);
  const captions = splitScript(script, ratio, settings?.fontSize || 32).filter((item) => item.trim() && item.trim() !== " ");
  if (!captions.length) throw new Error("文案为空，无法生成对齐配音");
  const partPaths = [];
  const segments = [];
  let cursor = 0;
  for (let index = 0; index < captions.length; index += 1) {
    const caption = captions[index];
    const aiffPath = path.join(workingDir, `voice-part-${String(index).padStart(3, "0")}.aiff`);
    const mp3Path = path.join(workingDir, `voice-part-${String(index).padStart(3, "0")}.mp3`);
    if (!fs.existsSync(mp3Path) || (await probeDuration(mp3Path).catch(() => 0)) < 0.1) {
      await synthesizeSystemVoiceMp3(caption, voiceId, aiffPath, mp3Path);
    }
    const duration = Math.max(0.18, await probeDuration(mp3Path));
    segments.push({ text: caption, start: cursor, end: cursor + duration });
    cursor += duration;
    partPaths.push(mp3Path);
  }
  if (partPaths.length === 1) {
    fs.copyFileSync(partPaths[0], outputPath);
  } else {
    const concatPath = path.join(workingDir, "voice-parts.txt");
    fs.writeFileSync(concatPath, partPaths.map((item) => `file '${escapeConcatPath(item)}'`).join("\n"), "utf8");
    await run(ffmpegPath, ["-y", "-f", "concat", "-safe", "0", "-i", concatPath, "-acodec", "libmp3lame", "-ar", "44100", "-ac", "2", outputPath]);
  }
  const finalDuration = await probeDuration(outputPath).catch(() => cursor);
  if (Math.abs(finalDuration - cursor) > 0.2 && finalDuration > 0.1) {
    const scale = finalDuration / Math.max(0.1, cursor);
    return {
      duration: finalDuration,
      segments: segments.map((segment) => ({ ...segment, start: segment.start * scale, end: segment.end * scale }))
    };
  }
  return { duration: cursor, segments };
}

async function normalizePromptAudioForIndexTts(inputPath, outputPath) {
  await run(ffmpegPath, ["-y", "-i", inputPath, "-vn", "-ar", "24000", "-ac", "1", outputPath]).catch((error) => {
    throw new Error(`IndexTTS 参考音频无法解析，请换 mp3/wav/m4a 等常见格式：${error.message}`);
  });
  const stats = fs.existsSync(outputPath) ? fs.statSync(outputPath) : null;
  if (!stats || stats.size < 800) throw new Error("IndexTTS 参考音频转码后为空，请重新上传一段更清晰的参考音频");
  const duration = await probeDuration(outputPath).catch(() => 0);
  if (duration < 0.5) throw new Error("IndexTTS 参考音频太短，请上传更清晰、时长更长的音色参考音频");
}

async function cacheIndexTtsPromptAudio(promptPath) {
  const hash = await hashFile(promptPath);
  const cachedPath = path.join(indexTtsPromptCacheDir, `${hash}.wav`);
  if (!fs.existsSync(cachedPath)) fs.copyFileSync(promptPath, cachedPath);
  return cachedPath;
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex").slice(0, 24)));
  });
}

async function synthesizeAlignedIndexTtsVoice(script, promptPath, workingDir, outputPath, ratio, settings, onProgress) {
  ensureDir(workingDir);
  const captions = splitScript(script, ratio, settings?.fontSize || 32).filter((item) => item.trim() && item.trim() !== " ");
  if (!captions.length) throw new Error("文案为空，无法生成 IndexTTS 配音");
  const fullText = normalizeIndexTtsFullText(script);
  try {
    return await synthesizeIndexTtsSingleText(fullText, captions, promptPath, workingDir, outputPath, onProgress);
  } catch (error) {
    const chunks = buildIndexTtsTextChunks(captions, 120, 4);
    if (chunks.length <= 1) throw error;
    return synthesizeIndexTtsChunks(captions, promptPath, workingDir, outputPath, onProgress);
  }
}

async function synthesizeIndexTtsCaptions(captions, promptPath, workingDir, outputPath, onProgress, shouldCancel = () => false) {
  ensureDir(workingDir);
  const partPaths = [];
  const segments = [];
  let cursor = 0;
  for (let index = 0; index < captions.length; index += 1) {
    if (shouldCancel()) throw new Error("IndexTTS 生成已取消");
    const caption = captions[index];
    onProgress?.(index + 1, captions.length);
    const wavPath = path.join(workingDir, `indextts-part-${String(index).padStart(3, "0")}.wav`);
    const mp3Path = path.join(workingDir, `indextts-part-${String(index).padStart(3, "0")}.mp3`);
    if (!fs.existsSync(mp3Path) || (await probeDuration(mp3Path).catch(() => 0)) < 0.1) {
      const result = await synthesizeIndexTtsSegment(caption, promptPath, wavPath, shouldCancel, (partial) => {
        onProgress?.(index + 1, captions.length, caption, "bridge-job", partial);
      });
      await run(ffmpegPath, ["-y", "-i", wavPath, "-acodec", "libmp3lame", "-ar", "44100", "-ac", "2", mp3Path]).catch((error) => {
        throw new Error(`IndexTTS 第 ${index + 1} 段音频转码失败：${error.message}`);
      });
      onProgress?.(index + 1, captions.length, caption, "segment", result);
    }
    const duration = Math.max(0.18, await probeDuration(mp3Path));
    segments.push({ text: caption, start: cursor, end: cursor + duration });
    cursor += duration;
    partPaths.push(mp3Path);
  }
  if (partPaths.length === 1) {
    fs.copyFileSync(partPaths[0], outputPath);
  } else {
    const concatPath = path.join(workingDir, "indextts-parts.txt");
    fs.writeFileSync(concatPath, partPaths.map((item) => `file '${escapeConcatPath(item)}'`).join("\n"), "utf8");
    await run(ffmpegPath, ["-y", "-f", "concat", "-safe", "0", "-i", concatPath, "-acodec", "libmp3lame", "-ar", "44100", "-ac", "2", outputPath]);
  }
  const finalDuration = await probeDuration(outputPath).catch(() => cursor);
  if (Math.abs(finalDuration - cursor) > 0.2 && finalDuration > 0.1) {
    const scale = finalDuration / Math.max(0.1, cursor);
    return {
      duration: finalDuration,
      segments: segments.map((segment) => ({ ...segment, start: segment.start * scale, end: segment.end * scale }))
    };
  }
  return { duration: cursor, segments };
}

async function synthesizeIndexTtsSingleText(text, captions, promptPath, workingDir, outputPath, onProgress, shouldCancel = () => false) {
  ensureDir(workingDir);
  if (shouldCancel()) throw new Error("IndexTTS 生成已取消");
  const cleanText = normalizeIndexTtsRequestText(text, "完整配音文案");
  if (!cleanText) throw new Error("文案为空，无法生成 IndexTTS 配音");
  const safeCaptions = captions.map((item) => String(item || "").trim()).filter(Boolean);
  if (!safeCaptions.length) throw new Error("字幕为空，无法生成字幕时间轴");
  const wavPath = path.join(workingDir, "indextts-single.wav");
  let generationResult = null;
  onProgress?.(1, 1, cleanText, "generating");
  if (!fs.existsSync(outputPath) || (await probeDuration(outputPath).catch(() => 0)) < 0.1) {
    generationResult = await synthesizeIndexTtsSegment(cleanText, promptPath, wavPath, shouldCancel, (partial) => {
      onProgress?.(1, 1, cleanText, "generating", partial);
    });
    if (shouldCancel()) throw new Error("IndexTTS 生成已取消");
    onProgress?.(1, 1, "正在转码并生成字幕时间轴", "finalizing", generationResult);
    await run(ffmpegPath, ["-y", "-i", wavPath, "-acodec", "libmp3lame", "-ar", "44100", "-ac", "2", outputPath]).catch((error) => {
      throw new Error(`IndexTTS 整段音频转码失败：${error.message}`);
    });
  }
  const duration = Math.max(0.18, await probeDuration(outputPath));
  return {
    duration,
    segments: distributeCaptionsByWeight(safeCaptions, 0, duration),
    diagnostics: {
      ...(generationResult || {}),
      textChars: captionLength(cleanText),
      captionCount: safeCaptions.length,
      generationMode: "single"
    }
  };
}

function normalizeIndexTtsRequestText(value, label = "IndexTTS 文本") {
  if (typeof value !== "string") {
    throw new Error(`${label}格式错误：系统准备传给 IndexTTS 的内容不是纯文本，已停止生成以避免卡死。`);
  }
  const text = value.replace(/\s+/g, " ").trim();
  if (/\[object Object\]/.test(text)) {
    throw new Error(`${label}格式错误：检测到对象内容被当成文字传入，已停止生成。`);
  }
  return text;
}

function buildIndexTtsTextChunks(captions, maxChunkChars = 120, maxChunks = 4) {
  const cleanCaptions = captions.map((item) => String(item || "").trim()).filter(Boolean);
  if (!cleanCaptions.length) return [];
  const totalChars = cleanCaptions.reduce((sum, item) => sum + captionLength(item), 0);
  const targetChars = Math.max(maxChunkChars, Math.ceil(totalChars / Math.max(1, maxChunks)));
  const chunks = [];
  let currentCaptions = [];
  let currentChars = 0;
  for (const caption of cleanCaptions) {
    const length = Math.max(1, captionLength(caption));
    if (currentCaptions.length && currentChars + length > targetChars) {
      chunks.push({ captions: currentCaptions, text: currentCaptions.join("，") });
      currentCaptions = [caption];
      currentChars = length;
    } else {
      currentCaptions.push(caption);
      currentChars += length;
    }
  }
  if (currentCaptions.length) chunks.push({ captions: currentCaptions, text: currentCaptions.join("，") });
  return chunks;
}

function indexTtsSinglePassCharLimit() {
  return Math.round(clampNumber(process.env.INDEXTTS_SINGLE_PASS_CHAR_LIMIT, 120, 1200, 420));
}

function makeIndexTtsSampleText(script, captions, maxChars = 22) {
  const cleanScript = String(script || "").replace(/\s+/g, " ").trim();
  const firstCaption = captions.find((item) => String(item || "").trim());
  const source = String(firstCaption || cleanScript).replace(/\s+/g, " ").trim();
  if (!source) return "";
  const sentenceMatch = source.match(/^(.{4,}?[。！？!?；;，,、：:\n])/u);
  const sentence = (sentenceMatch?.[1] || source).replace(/\s+/g, " ").trim();
  if (captionLength(sentence) <= maxChars) return sentence;
  return trimChineseTextByChars(sentence, maxChars);
}

function trimChineseTextByChars(text, maxChars) {
  const chars = Array.from(String(text || "").trim());
  if (chars.length <= maxChars) return chars.join("");
  const preferredBreaks = ["，", ",", "、", "：", ":", "；", ";", "。", "！", "？", "!", "?"];
  let cut = Math.max(6, maxChars);
  for (let index = Math.min(chars.length - 1, maxChars); index >= 6; index -= 1) {
    if (preferredBreaks.includes(chars[index])) {
      cut = index + 1;
      break;
    }
  }
  return chars.slice(0, cut).join("").replace(/[，,、：:；;]+$/u, "");
}

function normalizeIndexTtsFullText(script) {
  return String(script || "")
    .replace(/\r/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function synthesizeIndexTtsChunks(captions, promptPath, workingDir, outputPath, onProgress, shouldCancel = () => false) {
  return synthesizeIndexTtsPreparedChunks(
    buildIndexTtsTextChunks(captions),
    promptPath,
    workingDir,
    outputPath,
    onProgress,
    shouldCancel
  );
}

async function synthesizeIndexTtsPreparedChunks(chunks, promptPath, workingDir, outputPath, onProgress, shouldCancel = () => false) {
  ensureDir(workingDir);
  const safeChunks = (chunks || []).map((chunk, index) => {
    const captions = Array.isArray(chunk?.captions)
      ? chunk.captions.map((item) => String(item || "").trim()).filter(Boolean)
      : [];
    const text = normalizeIndexTtsRequestText(
      typeof chunk?.text === "string" ? chunk.text : captions.join("，"),
      `第 ${index + 1} 个 IndexTTS 大段`
    );
    return { captions, text };
  }).filter((chunk) => chunk.text && chunk.captions.length);
  if (!safeChunks.length) throw new Error("字幕为空，无法生成 IndexTTS 配音");
  const partPaths = [];
  const segments = [];
  let cursor = 0;
  for (let index = 0; index < safeChunks.length; index += 1) {
    if (shouldCancel()) throw new Error("IndexTTS 生成已取消");
    const chunk = safeChunks[index];
    const wavPath = path.join(workingDir, `indextts-chunk-${String(index).padStart(3, "0")}.wav`);
    const mp3Path = path.join(workingDir, `indextts-chunk-${String(index).padStart(3, "0")}.mp3`);
    onProgress?.(index + 1, safeChunks.length, chunk.text, "chunk");
    if (!fs.existsSync(mp3Path) || (await probeDuration(mp3Path).catch(() => 0)) < 0.1) {
      const result = await synthesizeIndexTtsSegment(chunk.text, promptPath, wavPath, shouldCancel, (partial) => {
        onProgress?.(index + 1, safeChunks.length, chunk.text, "bridge-job", partial);
      });
      if (shouldCancel()) throw new Error("IndexTTS 生成已取消");
      onProgress?.(index + 1, safeChunks.length, "正在转码并生成字幕时间轴", "finalizing", result);
      await run(ffmpegPath, ["-y", "-i", wavPath, "-acodec", "libmp3lame", "-ar", "44100", "-ac", "2", mp3Path]).catch((error) => {
        throw new Error(`IndexTTS 第 ${index + 1} 个大段音频转码失败：${error.message}`);
      });
    }
    const duration = Math.max(0.18, await probeDuration(mp3Path));
    segments.push(...distributeCaptionsByWeight(chunk.captions, cursor, cursor + duration));
    cursor += duration;
    partPaths.push(mp3Path);
  }
  if (partPaths.length === 1) {
    fs.copyFileSync(partPaths[0], outputPath);
  } else {
    const concatPath = path.join(workingDir, "indextts-chunks.txt");
    fs.writeFileSync(concatPath, partPaths.map((item) => `file '${escapeConcatPath(item)}'`).join("\n"), "utf8");
    await run(ffmpegPath, ["-y", "-f", "concat", "-safe", "0", "-i", concatPath, "-acodec", "libmp3lame", "-ar", "44100", "-ac", "2", outputPath]);
  }
  const finalDuration = await probeDuration(outputPath).catch(() => cursor);
  if (Math.abs(finalDuration - cursor) > 0.2 && finalDuration > 0.1) {
    const scale = finalDuration / Math.max(0.1, cursor);
    return {
      duration: finalDuration,
      segments: segments.map((segment) => ({ ...segment, start: segment.start * scale, end: segment.end * scale }))
    };
  }
  return { duration: cursor, segments };
}

async function processIndexTtsJob(id) {
  const task = indexTtsJobs.get(id);
  if (!task) throw new Error("IndexTTS 任务不存在");
  updateIndexTtsJob(id, {
    status: "running",
    message: indexTtsUsesGradioFirst() ? "正在连接 IndexTTS Gradio API" : "正在启动 IndexTTS 后台模型",
    progress: 3
  });
  const latest = indexTtsJobs.get(id);
  if (latest?.cancelRequested) {
    updateIndexTtsJob(id, { status: "cancelled", message: "已取消", progress: latest.progress || 0 });
    return;
  }
  try {
    const onProgress = (index, total, currentText, phase = "", result = null) => {
      const current = indexTtsJobs.get(id);
      const currentMode = current?.generationMode || task.generationMode;
      const safeCurrentText = typeof currentText === "string" ? currentText : "";
      const elapsed = Math.max(0, (Date.now() - (current?.startedAt || Date.now())) / 1000);
      const completed = Math.max(0, index - 1);
      const perSegment = completed > 0 ? elapsed / completed : null;
      const remaining = perSegment ? Math.max(0, (total - completed + 1) * perSegment) : null;
      const singleProgress = phase === "finalizing" ? 92 : 12;
      const diagnostics = {
        ...(current?.diagnostics || task.diagnostics || {}),
        activeEngine: result?.engine || current?.diagnostics?.activeEngine || task.diagnostics?.enginePreference || "v2-compatible",
        activeBackend: result?.backend || current?.diagnostics?.activeBackend || (indexTtsUsesGradioFirst() ? "gradio-pending" : "bridge"),
        attemptedApiName: result?.apiName || current?.diagnostics?.attemptedApiName,
        attemptedApiNames: result?.attemptedApiNames || current?.diagnostics?.attemptedApiNames,
        lastTextChars: result?.textChars ?? captionLength(safeCurrentText || task.generationText || ""),
        lastElapsedSeconds: result?.elapsedSeconds ?? current?.diagnostics?.lastElapsedSeconds,
        lastAudioDuration: result?.duration ?? current?.diagnostics?.lastAudioDuration,
        lastRtf: result?.rtf ?? current?.diagnostics?.lastRtf,
        bridgeJobId: result?.bridgeJobId || current?.diagnostics?.bridgeJobId,
        bridgeStatus: result?.bridgeStatus || current?.diagnostics?.bridgeStatus,
        bridgeStage: result?.bridgeStage || current?.diagnostics?.bridgeStage,
        gradioStatus: result?.gradioStatus || current?.diagnostics?.gradioStatus,
        lastParams: result?.params || current?.diagnostics?.lastParams
      };
      updateIndexTtsJob(id, {
        status: "running",
        currentIndex: index,
        total,
        currentText: safeCurrentText || task.captions[index - 1] || "",
        progress: currentMode === "single"
          ? singleProgress
          : Math.min(96, Math.max(5, Math.round(((index - 1) / Math.max(1, total)) * 92))),
        elapsedSeconds: Math.round(elapsed),
        estimatedRemainingSeconds: remaining == null ? null : Math.round(remaining),
        diagnostics,
        message: currentMode === "single"
          ? `${task.mode === "sample" ? "短试听" : "完整配音"}正在整段生成。${diagnostics.activeBackend === "gradio" ? "实际使用 Gradio API" : diagnostics.activeBackend === "bridge" ? "已回退 Bridge" : "正在尝试 Gradio API"}，已用时间会继续实时更新`
          : `${task.mode === "sample" ? "短试听" : "完整配音"}正在生成第 ${index}/${total} 个字幕段，完成后按每段真实时长对齐`
      });
    };
    const shouldCancel = () => Boolean(indexTtsJobs.get(id)?.cancelRequested);
    let alignment;
    try {
      alignment = task.generationMode === "single"
        ? await synthesizeIndexTtsSingleText(
          task.generationText || task.captions.join("，"),
          task.captions,
          task.promptPath,
          task.workingDir,
          task.outputPath,
          onProgress,
          shouldCancel
        )
        : await synthesizeIndexTtsPreparedChunks(
          task.textChunks?.length ? task.textChunks : task.captions.map((caption) => ({ captions: [caption], text: caption })),
          task.promptPath,
          task.workingDir,
          task.outputPath,
          onProgress,
          shouldCancel
        );
    } catch (error) {
      if (task.mode !== "full" || shouldCancel() || task.generationMode === "aligned-segments") throw error;
      const chunks = buildIndexTtsTextChunks(task.captions, 120, 4);
      if (chunks.length <= 1) throw error;
      updateIndexTtsJob(id, {
        generationMode: "chunked",
        total: chunks.length,
        currentIndex: 0,
        currentText: "",
        progress: 38,
        message: "整段生成不稳定，已自动切换为少量大段生成，提高成功率",
        error: ""
      });
      const chunkAlignment = await synthesizeIndexTtsPreparedChunks(
        chunks,
        task.promptPath,
        task.workingDir,
        task.outputPath,
        onProgress,
        shouldCancel
      );
      alignment = {
        ...chunkAlignment,
        segments: chunkAlignment.segments,
        diagnostics: {
          ...(chunkAlignment.diagnostics || {}),
          generationMode: "chunked",
          fallbackChunks: chunks.length
        }
      };
    }
    if (task.mode === "full") {
      updateIndexTtsJob(id, {
        status: "running",
        progress: 94,
        currentText: "",
        message: "配音已快速生成，正在用本地快速规则同步字幕时间"
      });
      const fastAlignment = await buildFastSubtitleAlignment(task.captions, task.outputPath, alignment.duration);
      alignment = {
        ...alignment,
        segments: fastAlignment.segments,
        diagnostics: {
          ...(alignment.diagnostics || {}),
          alignmentBackend: fastAlignment.backend,
          alignmentMatchRatio: fastAlignment.matchRatio,
          alignmentMode: fastAlignment.mode,
          speechSegmentCount: fastAlignment.speechSegmentCount,
          alignmentWarnings: fastAlignment.warnings || []
        }
      };
    }
    const finalTask = indexTtsJobs.get(id);
    if (finalTask?.cancelRequested) {
      updateIndexTtsJob(id, { status: "cancelled", message: "已取消", progress: finalTask.progress || 0 });
      return;
    }
    const elapsed = Math.max(0, Math.round((Date.now() - (task.startedAt || Date.now())) / 1000));
    updateIndexTtsJob(id, {
      status: "completed",
      message: task.mode === "sample" ? "短试听已生成" : "完整配音已生成，可试听/导出；字幕已快速同步",
      progress: 100,
      currentIndex: finalTask?.total || (task.generationMode === "single" ? 1 : task.captions.length),
      total: finalTask?.total || (task.generationMode === "single" ? 1 : task.captions.length),
      currentText: "",
      elapsedSeconds: elapsed,
      estimatedRemainingSeconds: 0,
      audioUrl: `${publicVoicePreviewsPath}/${path.basename(task.workingDir)}/${path.basename(task.outputPath)}?v=${Date.now()}`,
      duration: alignment.duration,
      subtitleSegments: alignment.segments,
      diagnostics: {
        ...(finalTask?.diagnostics || task.diagnostics || {}),
        ...(alignment.diagnostics || {}),
        audioDuration: alignment.duration,
        totalElapsedSeconds: elapsed,
        totalRtf: alignment.duration > 0 ? elapsed / alignment.duration : null
      }
    });
  } catch (error) {
    const cancelled = /已取消/.test(error.message || "");
    updateIndexTtsJob(id, {
      status: cancelled ? "cancelled" : "failed",
      message: cancelled ? "已取消" : "IndexTTS 生成失败",
      error: cancelled ? "" : readableIndexTtsError(error)
    });
  }
}

async function synthesizeIndexTtsSegment(text, promptPath, outputPath, shouldCancel = () => false, onStatus = null) {
  let lastError = null;
  const backends = indexTtsBackendCandidates();
  for (const backend of backends) {
    try {
      if (shouldCancel()) throw new Error("IndexTTS 生成已取消");
      const result = backend === "gradio"
        ? await callIndexTtsGradio(text, promptPath, outputPath)
        : await callIndexTtsBridge(text, promptPath, outputPath, indexTtsEngineCandidates()[0], shouldCancel, onStatus);
      const duration = await probeDuration(outputPath).catch(() => 0);
      if (duration >= 0.1) return { ...result, backend, duration: result?.duration || duration };
      throw new Error("生成了空音频");
    } catch (error) {
      lastError = error;
      const existingDuration = await probeDuration(outputPath).catch(() => 0);
      if (existingDuration >= 0.1) return { duration: existingDuration, backend, recoveredFromExistingFile: true };
      if (backend === "bridge" && isRetryableIndexTtsError(error)) {
        await recoverIndexTtsBridge(error);
        try {
          const retryResult = await callIndexTtsBridge(text, promptPath, outputPath, indexTtsEngineCandidates()[0], shouldCancel, onStatus);
          const retryDuration = await probeDuration(outputPath).catch(() => 0);
          if (retryDuration >= 0.1) return { ...retryResult, backend, duration: retryResult?.duration || retryDuration };
        } catch (retryError) {
          lastError = retryError;
        }
      }
    }
  }
  throw new Error(readableIndexTtsError(lastError));
}

async function callIndexTtsGradio(text, promptPath, outputPath) {
  if (!indexTtsGradioEnabled()) throw new Error("IndexTTS Gradio API 未启用");
  const baseUrl = indexTtsGradioBaseUrl();
  const parsed = new URL(baseUrl);
  const host = parsed.hostname || "127.0.0.1";
  const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
  const portOpen = await isTcpPortOpen(host, port, 1200);
  if (!portOpen) throw new Error("IndexTTS Gradio API 未启动，请先打开桌面 IndexTTS 服务");

  const projectDir = indexTtsProjectDir();
  const pythonPath = indexTtsPythonPath(projectDir);
  if (!pythonPath || !fs.existsSync(pythonPath)) throw new Error(`${indexTtsPythonReason(projectDir)}，无法调用 Gradio API`);
  const params = indexTtsGenerationParams(text, "gradio-api");
  const payload = {
    baseUrl,
    apiNames: indexTtsGradioApiNames(),
    text,
    promptPath,
    outputPath,
    params
  };
  const started = Date.now();
  const result = await runJsonProcess(
    pythonPath,
    [path.join(rootDir, "server", "indextts_gradio_client.py")],
    payload,
    {
      cwd: projectDir,
      env: indexTtsProcessEnv(projectDir),
      timeoutMs: indexTtsRequestTimeoutMs()
    }
  );
  if (!result?.ok) throw new Error(result?.error || "IndexTTS Gradio API 生成失败");
  if (!fs.existsSync(outputPath)) throw new Error("IndexTTS Gradio API 没有生成音频文件");
  const duration = await probeDuration(outputPath).catch(() => 0);
  return {
    ...result,
    duration,
    engine: "Gradio API",
    backend: "gradio",
    elapsedSeconds: result.elapsedSeconds || Math.max(0.001, (Date.now() - started) / 1000),
    rtf: duration > 0 ? (result.elapsedSeconds || Math.max(0.001, (Date.now() - started) / 1000)) / duration : null,
    params
  };
}

async function callIndexTtsBridge(text, promptPath, outputPath, engine = indexTtsEngineCandidates()[0], shouldCancel = () => false, onStatus = null) {
  await ensureIndexTtsService();
  const base = indexTtsBaseUrl();
  const params = indexTtsGenerationParams(text, engine);
  const jobResponse = await fetchWithTimeout(`${base}/jobs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      promptPath,
      outputPath,
      ...params
    })
  }, 10000);
  const created = await jobResponse.json().catch(() => ({}));
  if (!jobResponse.ok || !created?.ok || !created?.id) {
    const message = created?.error || created?.trace || `HTTP ${jobResponse.status}`;
    throw new Error(`IndexTTS Bridge 任务创建失败：${String(message).slice(0, 800)}`);
  }
  const bridgeJobId = created.id;
  onStatus?.({
    backend: "bridge",
    engine: "Bridge",
    bridgeJobId,
    bridgeStatus: created.status || "queued",
    bridgeStage: created.stage || "queued",
    textChars: captionLength(text),
    params
  });

  const started = Date.now();
  const timeoutMs = indexTtsBridgeJobTimeoutMs();
  let payload = created;
  while (true) {
    if (shouldCancel()) {
      await fetchWithTimeout(`${base}/jobs/${bridgeJobId}/cancel`, { method: "POST" }, 5000).catch(() => null);
      throw new Error("IndexTTS 生成已取消");
    }
    if (Date.now() - started > timeoutMs) {
      await fetchWithTimeout(`${base}/jobs/${bridgeJobId}/cancel`, { method: "POST" }, 5000).catch(() => null);
      throw new Error("IndexTTS Bridge 后台任务仍在运行但超过等待上限，请稍后刷新状态或缩短文案重试");
    }
    await wait(indexTtsBridgePollIntervalMs());
    const statusResponse = await fetchWithTimeout(`${base}/jobs/${bridgeJobId}`, {}, 8000);
    payload = await statusResponse.json().catch(() => ({}));
    if (!statusResponse.ok || !payload?.ok) {
      const message = payload?.error || payload?.trace || `HTTP ${statusResponse.status}`;
      throw new Error(`IndexTTS Bridge 状态读取失败：${String(message).slice(0, 800)}`);
    }
    onStatus?.({
      backend: "bridge",
      engine: payload.engine || "Bridge",
      bridgeJobId,
      bridgeStatus: payload.status,
      bridgeStage: payload.stage,
      elapsedSeconds: payload.elapsedSeconds,
      textChars: payload.textChars || captionLength(text),
      duration: payload.duration,
      rtf: payload.rtf,
      params
    });
    if (payload.status === "completed") break;
    if (payload.status === "cancelled") throw new Error("IndexTTS 生成已取消");
    if (payload.status === "failed") {
      const message = payload.error || payload.trace || "未知错误";
      throw new Error(`IndexTTS Bridge 生成失败：${String(message).slice(0, 800)}`);
    }
  }

  const resultPath = payload.path || outputPath;
  if (resultPath !== outputPath && fs.existsSync(resultPath)) fs.copyFileSync(resultPath, outputPath);
  if (!fs.existsSync(outputPath)) throw new Error("IndexTTS Bridge 没有生成音频文件");
  return {
    ...payload,
    bridgeJobId,
    bridgeStatus: payload.status,
    bridgeStage: payload.stage,
    engine: payload.engine || "Bridge",
    backend: "bridge",
    params
  };
}

function readableIndexTtsError(error) {
  const raw = String(error?.message || error || "");
  if (/Gradio API 未启动|Failed to connect|Could not connect|Connection refused|ECONNREFUSED/i.test(raw)) {
    return "IndexTTS Gradio API 没有连接上，请确认桌面 IndexTTS 的 7860 服务已打开；系统会尝试 Bridge 兜底。";
  }
  if (/gradio_client|No module named ['"]?gradio_client|ModuleNotFoundError/i.test(raw)) {
    return "IndexTTS Gradio API 调用环境缺少 gradio_client，请把 INDEXTTS_PYTHON_BIN 指向已安装 IndexTTS/Gradio 依赖的 Python 环境，或在该环境安装 gradio_client。";
  }
  if (/配置的 IndexTTS Python 不存在|Python 环境不存在|no such file or directory/i.test(raw)) {
    return "IndexTTS Python 环境没有找到，请在服务器 .env 里把 INDEXTTS_PYTHON_BIN 填成 AutoDL 上真实的 Python 路径。";
  }
  if (/未找到 IndexTTS Gradio 生成 API|端点不匹配|Gradio API.*(生成失败|returned no audio|no audio file)|api_name|Cannot find a function|Invalid api_name|No function/i.test(raw)) {
    return "IndexTTS Gradio API 端点不匹配：当前 7860 页面没有暴露可用的配音生成接口，或接口参数和 WebUI 不一致；系统会尝试 Bridge 兜底。";
  }
  if (/不是纯文本|对象内容被当成文字|\[object Object\]/i.test(raw)) {
    return "IndexTTS 文案准备失败：系统检测到非文字内容被传入配音接口，已停止生成以避免卡死。请重试生成。";
  }
  if (/emo_condition_module|UnifiedVoice/i.test(raw)) {
    return "IndexTTS 旧版快速引擎和当前模型不兼容，已改为只使用稳定的 IndexTTS2。请重启网站服务后重新生成。";
  }
  if (/max_mel_tokens|exceeding max/i.test(raw)) {
    return "这一段文案对当前生成上限太长，系统会改用少量大段生成。请重试一次；如果仍失败，请把文案按自然段稍微分开。";
  }
  if (/后台任务仍在运行|Bridge 状态读取失败/i.test(raw)) {
    return "IndexTTS 后台任务还在生成或状态读取暂时中断，请稍后刷新进度；如果长期无变化，再取消后重试。";
  }
  if (/fetch failed|ECONNREFUSED|socket|aborted|operation was aborted/i.test(raw)) {
    return "IndexTTS 后台连接中断：系统已改为后台任务轮询，请确认服务仍在运行后重试。";
  }
  if (/promptPath|音色参考|does not exist/i.test(raw)) {
    return "音色参考音频没有读取成功，请重新上传参考音频。";
  }
  return `IndexTTS 生成失败：${raw.slice(0, 220) || "未知错误"}`;
}

function indexTtsRequestTimeoutMs() {
  return Number(process.env.INDEXTTS_TIMEOUT_MS || 1800000);
}

function indexTtsBridgeJobTimeoutMs() {
  return Number(process.env.INDEXTTS_BRIDGE_JOB_TIMEOUT_MS || 14400000);
}

function indexTtsBridgePollIntervalMs() {
  return Math.round(clampNumber(process.env.INDEXTTS_BRIDGE_POLL_INTERVAL_MS, 800, 6000, 2200));
}

function indexTtsEnginePreference() {
  return "v2-compatible";
}

function indexTtsEngineCandidates() {
  return ["v2-compatible"];
}

function indexTtsGenerationParams(text, engine = "v2-compatible") {
  return {
    engine: "v2-compatible",
    maxTextTokensPerSegment: indexTtsMaxTextTokensPerSegment(),
    intervalSilence: indexTtsIntervalSilenceMs(),
    maxMelTokens: indexTtsMaxMelTokens(text),
    numBeams: indexTtsNumBeams(),
    topK: indexTtsTopK(),
    topP: indexTtsTopP(),
    temperature: indexTtsTemperature(),
    repetitionPenalty: indexTtsRepetitionPenalty(),
    lengthPenalty: indexTtsLengthPenalty(),
    segmentsBucketMaxSize: Math.round(clampNumber(process.env.INDEXTTS_SEGMENTS_BUCKET_MAX_SIZE, 1, 8, 4))
  };
}

function indexTtsMaxTextTokensPerSegment() {
  return Math.round(clampNumber(process.env.INDEXTTS_MAX_TEXT_TOKENS_PER_SEGMENT, 20, 240, 120));
}

function indexTtsIntervalSilenceMs() {
  return Math.round(clampNumber(process.env.INDEXTTS_INTERVAL_SILENCE_MS, 0, 1000, 80));
}

function indexTtsMaxMelTokens(text) {
  const configured = Number(process.env.INDEXTTS_MAX_MEL_TOKENS || 0);
  if (Number.isFinite(configured) && configured > 0) return Math.round(clampNumber(configured, 80, 1500, 1500));
  const chars = captionLength(text);
  if (chars <= 40) return 360;
  if (chars <= 90) return 520;
  if (chars <= 180) return 760;
  if (chars <= 360) return 1050;
  return 1500;
}

function indexTtsNumBeams() {
  return Math.round(clampNumber(process.env.INDEXTTS_NUM_BEAMS, 1, 10, 1));
}

function indexTtsTopK() {
  return Math.round(clampNumber(process.env.INDEXTTS_TOP_K, 0, 100, 30));
}

function indexTtsTopP() {
  return clampNumber(process.env.INDEXTTS_TOP_P, 0.05, 1, 0.8);
}

function indexTtsTemperature() {
  return clampNumber(process.env.INDEXTTS_TEMPERATURE, 0.1, 2, 0.8);
}

function indexTtsRepetitionPenalty() {
  return clampNumber(process.env.INDEXTTS_REPETITION_PENALTY, 0.1, 20, 10);
}

function indexTtsLengthPenalty() {
  return clampNumber(process.env.INDEXTTS_LENGTH_PENALTY, -2, 2, 0);
}

function isRetryableIndexTtsError(error) {
  const message = String(error?.message || error || "");
  return /fetch failed|ECONNREFUSED|ECONNRESET|EPIPE|UND_ERR|socket|terminated|aborted|timeout|timed out|HTTP 50[023]|没有生成音频文件|空音频/i.test(message);
}

async function recoverIndexTtsBridge(error) {
  await wait(1200);
  const status = await indexTtsProviderStatus({ probe: true });
  if (status.available) return;
  if (status.portOpen && !indexTtsProcess) {
    throw new Error(`IndexTTS Bridge 端口已被占用但不可用，无法自动重启。原始错误：${error.message || error}`);
  }
  await stopManagedIndexTtsProcess("生成失败后自动重启");
  if (!indexTtsAutoStartEnabled()) {
    throw new Error(`IndexTTS Bridge 断开，且未启用自动启动。原始错误：${error.message || error}`);
  }
  if (!indexTtsStarting) indexTtsStarting = startIndexTtsService();
  try {
    await indexTtsStarting;
  } finally {
    indexTtsStarting = null;
  }
  const ready = await indexTtsProviderStatus({ probe: true });
  if (!ready.available) throw new Error(`IndexTTS Bridge 自动重启后仍不可用：${ready.reason || "请查看日志"}`);
}

async function stopManagedIndexTtsProcess(reason = "restart") {
  const proc = indexTtsProcess;
  if (!proc) return;
  try {
    const logPath = path.join(indexTtsLogDir, "indextts.log");
    fs.appendFileSync(logPath, `\n[${new Date().toISOString()}] Stopping managed IndexTTS Bridge: ${reason}\n`);
  } catch {
    // Logging should not block recovery.
  }
  await new Promise((resolve) => {
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      if (indexTtsProcess === proc) indexTtsProcess = null;
      resolve();
    };
    proc.once("close", done);
    try {
      proc.kill("SIGTERM");
    } catch {
      done();
    }
    setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {
        // Already gone.
      }
      done();
    }, 5000);
  });
}

async function alignExternalVoiceToScript(script, voicePath, duration, ratio, settings) {
  const captions = splitScript(script, ratio, settings?.fontSize || 32).filter((item) => item.trim() && item.trim() !== " ");
  const alignment = await buildFastSubtitleAlignment(captions, voicePath, duration);
  return alignment.segments;
}

async function buildFastSubtitleAlignment(captions, voicePath, duration) {
  const cleanCaptions = (Array.isArray(captions) ? captions : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean);
  if (!cleanCaptions.length) {
    return {
      backend: "fast-local",
      mode: "text-weight",
      segments: [],
      matchRatio: 1,
      speechSegmentCount: 0,
      warnings: ["没有可用字幕文本"]
    };
  }
  const safeDuration = Math.max(0.3, Number(duration) || await probeDuration(voicePath).catch(() => 0));
  let speechSegments = [];
  let warnings = [];
  try {
    speechSegments = await detectSpeechSegments(voicePath, safeDuration, { silenceDuration: 0.18, noise: "-35dB" });
  } catch (error) {
    warnings = [`停顿检测失败，已按字数快速同步：${String(error.message || error).slice(0, 120)}`];
  }
  const segments = alignCaptionsToSpeech(cleanCaptions, speechSegments, safeDuration);
  const normalized = normalizeSubtitleSegments(segments.length ? segments : distributeCaptionsByWeight(cleanCaptions, 0, safeDuration));
  return {
    backend: "fast-local",
    mode: speechSegments.length > 1 ? "silence-weighted" : "text-weight",
    segments: normalized,
    matchRatio: 1,
    speechSegmentCount: speechSegments.length,
    warnings
  };
}

async function alignCaptionsWithConfiguredBackend(captions, voicePath, duration) {
  const status = alignmentProviderStatus();
  if (!status.available) {
    throw new Error(`音频识别校准未安装：${status.reason || "请先配置 whisper.cpp"}。当前快速同步字幕仍可试听、导出和创建视频。`);
  }
  const transcript = await transcribeWithWhisper(voicePath);
  const segments = alignCaptionsToTranscript(captions, transcript.segments, duration);
  return { backend: "whisper-cpp", segments, matchRatio: null, warnings: [] };
}

async function transcribeWithWhisper(inputPath) {
  const status = whisperCppProviderStatus();
  if (!status.available) throw new Error(status.reason);
  const id = crypto.randomUUID();
  const wavPath = path.join(voicePreviewDir, `${id}-whisper.wav`);
  const outputPrefix = path.join(voicePreviewDir, `${id}-whisper`);
  await run(ffmpegPath, ["-y", "-i", inputPath, "-vn", "-ar", "16000", "-ac", "1", wavPath]);
  await run(status.bin, [
    "-m",
    status.model,
    "-f",
    wavPath,
    "-l",
    status.language,
    "-oj",
    "-of",
    outputPrefix
  ]);
  const jsonPath = `${outputPrefix}.json`;
  if (!fs.existsSync(jsonPath)) throw new Error("Whisper 没有生成识别结果，请检查模型和命令路径");
  const payload = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  const rawSegments = Array.isArray(payload.transcription)
    ? payload.transcription
    : Array.isArray(payload.segments)
      ? payload.segments
      : [];
  const segments = rawSegments
    .map((segment) => ({
      text: String(segment.text || "").trim(),
      start: whisperTimeToSeconds(segment.timestamps?.from ?? segment.start ?? segment.t0),
      end: whisperTimeToSeconds(segment.timestamps?.to ?? segment.end ?? segment.t1)
    }))
    .filter((segment) => segment.text && Number.isFinite(segment.start) && Number.isFinite(segment.end) && segment.end > segment.start);
  if (!segments.length) throw new Error("Whisper 没有识别到可用中文内容，无法精准对齐");
  return { segments };
}

function alignCaptionsToTranscript(captions, transcriptSegments, duration) {
  const cleanCaptions = captions.map((item) => String(item || "").trim()).filter(Boolean);
  const timeline = transcriptCharacterTimeline(transcriptSegments);
  const transcriptText = timeline.map((item) => item.char).join("");
  if (!cleanCaptions.length || !timeline.length || !transcriptText) throw new Error("识别内容为空，无法对齐文案");
  const aligned = [];
  let searchFrom = 0;
  let matched = 0;
  for (const caption of cleanCaptions) {
    const target = normalizeSpeechText(caption);
    let found = target ? transcriptText.indexOf(target, searchFrom) : -1;
    if (found < 0 && target.length > 5) found = fuzzyFindTranscriptIndex(transcriptText, target, searchFrom);
    if (found >= 0) {
      const endIndex = Math.min(timeline.length - 1, found + Math.max(1, target.length) - 1);
      aligned.push({
        text: caption,
        start: timeline[Math.max(0, found)].start,
        end: Math.max(timeline[endIndex].end, timeline[Math.max(0, found)].start + 0.18)
      });
      searchFrom = Math.min(timeline.length, endIndex + 1);
      matched += 1;
    } else {
      aligned.push({ text: caption, start: -1, end: -1 });
    }
  }
  const matchRatio = matched / Math.max(1, cleanCaptions.length);
  if (matchRatio < 0.45) {
    throw new Error("配音内容和文案不一致，无法精准对齐。请确认外部配音就是这份文案。");
  }
  return fillMissingAlignedSegments(aligned, duration);
}

function transcriptCharacterTimeline(segments) {
  const chars = [];
  for (const segment of segments) {
    const text = normalizeSpeechText(segment.text);
    const start = Math.max(0, Number(segment.start) || 0);
    const end = Math.max(start + 0.18, Number(segment.end) || start + 0.18);
    const span = end - start;
    const textChars = Array.from(text);
    textChars.forEach((char, index) => {
      const charStart = start + span * (index / Math.max(1, textChars.length));
      const charEnd = start + span * ((index + 1) / Math.max(1, textChars.length));
      chars.push({ char, start: charStart, end: charEnd });
    });
  }
  return chars;
}

function fillMissingAlignedSegments(segments, duration) {
  const result = [...segments];
  for (let index = 0; index < result.length; index += 1) {
    if (result[index].start >= 0) continue;
    const previous = [...result].slice(0, index).reverse().find((item) => item.start >= 0);
    const next = result.slice(index + 1).find((item) => item.start >= 0);
    const start = previous ? previous.end : 0;
    const end = next ? next.start : duration;
    const missingRun = [];
    let cursor = index;
    while (cursor < result.length && result[cursor].start < 0) {
      missingRun.push(cursor);
      cursor += 1;
    }
    const distributed = distributeCaptionsByWeight(missingRun.map((item) => result[item].text), start, Math.max(start + 0.2, end));
    distributed.forEach((segment, offset) => {
      result[missingRun[offset]] = segment;
    });
    index = cursor - 1;
  }
  return result.map((segment) => ({
    ...segment,
    start: clampNumber(segment.start, 0, duration, 0),
    end: clampNumber(segment.end, segment.start + 0.18, duration, segment.start + 0.18)
  }));
}

function fuzzyFindTranscriptIndex(transcriptText, target, from) {
  const windowSize = Math.max(4, Math.min(target.length, 12));
  const probes = [
    target.slice(0, windowSize),
    target.slice(Math.max(0, Math.floor(target.length / 2) - Math.floor(windowSize / 2)), Math.max(0, Math.floor(target.length / 2) - Math.floor(windowSize / 2)) + windowSize),
    target.slice(-windowSize)
  ].filter((item) => item.length >= 3);
  for (const probe of probes) {
    const found = transcriptText.indexOf(probe, from);
    if (found >= 0) return found;
  }
  return -1;
}

function normalizeSpeechText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\u4e00-\u9fff]+/gu, "")
    .trim();
}

function whisperTimeToSeconds(value) {
  if (typeof value === "number") return value > 1000 ? value / 1000 : value;
  const text = String(value || "").trim();
  if (!text) return NaN;
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text);
  const parts = text.split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return NaN;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return NaN;
}

async function synthesizeOnlineFallbackVoice(text, outputPath, systemError) {
  const chunks = splitTtsText(text, 150);
  if (!chunks.length) throw new Error("配音文本为空");
  const chunkPaths = [];
  for (let index = 0; index < chunks.length; index += 1) {
    const chunkPath = `${outputPath}.part-${String(index).padStart(3, "0")}.mp3`;
    const url = new URL("https://translate.google.com/translate_tts");
    url.searchParams.set("ie", "UTF-8");
    url.searchParams.set("client", "tw-ob");
    url.searchParams.set("tl", "zh-CN");
    url.searchParams.set("q", chunks[index]);
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 AppleWebKit/537.36 Chrome/120 Safari/537.36",
        Referer: "https://translate.google.com/"
      }
    }).catch((error) => {
      throw new Error(`在线备用配音请求失败：${error.message}`);
    });
    if (!response.ok) throw new Error(`在线备用配音失败：HTTP ${response.status}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length < 800) throw new Error("在线备用配音返回了空音频");
    fs.writeFileSync(chunkPath, buffer);
    chunkPaths.push(chunkPath);
  }
  if (chunkPaths.length === 1) {
    fs.copyFileSync(chunkPaths[0], outputPath);
    return;
  }
  const concatPath = `${outputPath}.parts.txt`;
  fs.writeFileSync(concatPath, chunkPaths.map((item) => `file '${escapeConcatPath(item)}'`).join("\n"), "utf8");
  await run(ffmpegPath, ["-y", "-f", "concat", "-safe", "0", "-i", concatPath, "-acodec", "libmp3lame", "-ar", "44100", "-ac", "2", outputPath]).catch((error) => {
    throw new Error(`本机配音不可用，在线备用配音合并也失败：${error.message || systemError?.message || "未知错误"}`);
  });
}

async function processExternalVoiceAudio(inputPath, outputPath, audioSettings) {
  const compressSilence = audioSettings?.compressVoiceSilence !== false;
  const filters = compressSilence
    ? [
        "silenceremove=start_periods=1:start_duration=0.12:start_threshold=-45dB",
        "silenceremove=stop_periods=-1:stop_duration=0.6:stop_threshold=-42dB:stop_silence=0.25",
        "aresample=44100"
      ].join(",")
    : "aresample=44100";
  await run(ffmpegPath, [
    "-y",
    "-i",
    inputPath,
    "-vn",
    "-af",
    filters,
    "-acodec",
    "libmp3lame",
    "-ar",
    "44100",
    "-ac",
    "2",
    outputPath
  ]);
}

async function normalizeFinalVoiceAudio(inputPath, outputPath) {
  await run(ffmpegPath, [
    "-y",
    "-i",
    inputPath,
    "-vn",
    "-af",
    "aresample=44100",
    "-acodec",
    "libmp3lame",
    "-ar",
    "44100",
    "-ac",
    "2",
    outputPath
  ]);
}

async function exportVoiceAudioFile(inputPath, outputPath, formatConfig, volume = 1) {
  const filters = [`volume=${clampNumber(volume, 0, 2, 1)}`, "aresample=44100"];
  await run(ffmpegPath, [
    "-y",
    "-i",
    inputPath,
    "-vn",
    "-af",
    filters.join(","),
    ...formatConfig.args,
    outputPath
  ]);
}

async function synthesizeMiniMax(text, voiceId, outputPath) {
  if (!isMiniMaxEnabled()) throw new Error("MiniMax 仅预留，当前未启用，请使用本机系统配音");
  const apiKey = process.env.MINIMAX_API_KEY;
  const base = process.env.MINIMAX_API_BASE || "https://api.minimax.io";
  const response = await fetch(miniMaxUrl(base, "/v1/t2a_v2"), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: process.env.MINIMAX_TTS_MODEL || "speech-2.8-turbo",
      text: text.slice(0, 9990),
      stream: false,
      language_boost: "auto",
      output_format: "hex",
      voice_setting: {
        voice_id: voiceId,
        speed: 1,
        vol: 1,
        pitch: 0
      },
      audio_setting: {
        sample_rate: 44100,
        bitrate: 128000,
        format: "mp3",
        channel: 2
      }
    })
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.data?.audio) {
    const message = payload?.base_resp?.status_msg || payload?.message || "MiniMax 配音生成失败";
    throw new Error(message);
  }
  fs.writeFileSync(outputPath, Buffer.from(payload.data.audio, "hex"));
}

async function getMiniMaxVoices() {
  if (!isMiniMaxEnabled()) return [];
  try {
    const base = process.env.MINIMAX_API_BASE || "https://api.minimax.io";
    const response = await fetch(miniMaxUrl(base, "/v1/get_voice"), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.MINIMAX_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ voice_type: "all" })
    });
    const payload = await response.json();
    if (!response.ok || payload?.base_resp?.status_code !== 0) throw new Error(payload?.base_resp?.status_msg || "MiniMax 音色读取失败");
    const groups = [
      ...(payload.system_voice || []),
      ...(payload.voice_cloning || []),
      ...(payload.voice_generation || [])
    ];
    return groups.slice(0, 120).map((voice) => ({
      id: voice.voice_id,
      label: voice.voice_name || voice.voice_id,
      provider: "minimax",
      description: Array.isArray(voice.description) ? voice.description.join(" ") : ""
    }));
  } catch (error) {
    console.warn(`MiniMax 音色读取失败：${error.message}`);
    return [];
  }
}

async function getSystemVoices() {
  if (!fs.existsSync("/usr/bin/say")) return [];
  const output = await capture("/usr/bin/say", ["-v", "?"]);
  return output
    .split("\n")
    .map((line) => {
      const match = line.match(/^(.+?)\s+([a-z]{2}_[A-Z]{2})\s+#\s*(.*)$/);
      if (!match) return null;
      const [, id, locale, sample] = match;
      const priority = locale === "zh_CN" ? 4 : locale.startsWith("zh_") ? 3 : /ja_|ko_/.test(locale) ? 2 : locale.startsWith("en_") ? 1 : 0;
      return {
        id: id.trim(),
        label: `${id.trim()} · ${locale}`,
        provider: "system",
        description: sample,
        priority
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.priority - a.priority || a.label.localeCompare(b.label, "zh-Hans-CN"))
    .slice(0, 80);
}

async function searchImages(query, limit, signal, options = {}) {
  throwIfAborted(signal);
  const diagnostics = Array.isArray(options.diagnostics) ? options.diagnostics : [];
  const primaryTasks = [
    { provider: "Pixabay", run: () => searchPixabayImages(query, limit, signal, options) },
    { provider: "Pexels", run: () => searchPexelsImages(query, limit, signal, options) }
  ];
  const primarySearches = await Promise.allSettled(primaryTasks.map((task) => task.run()));
  const primaryImages = [];
  const seenPrimary = new Set();
  primarySearches.forEach((result, index) => {
    const provider = primaryTasks[index].provider;
    if (result.status === "fulfilled") {
      diagnostics.push({ provider, ok: true, count: result.value.length, message: result.value.length ? `找到 ${result.value.length} 张候选图` : "API 请求成功，但没有匹配结果" });
    } else {
      diagnostics.push({ provider, ok: false, count: 0, message: result.reason?.message || `${provider} 请求失败` });
    }
  });
  for (const result of primarySearches) {
    throwIfAborted(signal);
    if (result.status !== "fulfilled") continue;
    for (const image of rankImagesForQuery(result.value, query)) {
      if (isIrrelevantImageForQuery(image, query)) continue;
      const keys = imageDuplicateKeys(image);
      if (!keys.length || keys.some((key) => seenPrimary.has(key))) continue;
      keys.forEach((key) => seenPrimary.add(key));
      primaryImages.push(image);
    }
  }
  if (primaryImages.length >= Math.min(2, limit) || (primaryImages.length && options.fast)) {
    return rankImagesForQuery(primaryImages, query).slice(0, limit);
  }

  if (options.fast) {
    const duckImages = await searchDuckDuckGoImages(query, limit, signal).catch((error) => {
      diagnostics.push({ provider: "DuckDuckGo Images", ok: false, count: 0, message: error.message || "兜底找图失败" });
      return [];
    });
    diagnostics.push({ provider: "DuckDuckGo Images", ok: true, count: duckImages.length, message: duckImages.length ? `兜底找到 ${duckImages.length} 张候选图` : "兜底无结果" });
    if (duckImages.length >= Math.min(3, limit)) return rankImagesForQuery([...primaryImages, ...duckImages], query).slice(0, limit);
    const commonsImages = await searchCommonsImages(query, limit, signal).catch((error) => {
      diagnostics.push({ provider: "Wikimedia Commons", ok: false, count: 0, message: error.message || "兜底找图失败" });
      return [];
    });
    diagnostics.push({ provider: "Wikimedia Commons", ok: true, count: commonsImages.length, message: commonsImages.length ? `兜底找到 ${commonsImages.length} 张候选图` : "兜底无结果" });
    return rankImagesForQuery([...primaryImages, ...duckImages, ...commonsImages], query).slice(0, limit);
  }
  const searchTasks = [
    { provider: "DuckDuckGo Images", run: () => searchDuckDuckGoImages(query, limit, signal) },
    { provider: "Wikipedia", run: () => searchWikipediaPageImages(query, limit, signal) },
    { provider: "Wikimedia Commons", run: () => searchCommonsImages(query, limit, signal) },
    { provider: "Openverse", run: () => searchOpenverseImages(query, limit, signal) }
  ];
  const searches = await Promise.allSettled(searchTasks.map((task) => task.run()));
  searches.forEach((result, index) => {
    const provider = searchTasks[index].provider;
    if (result.status === "fulfilled") {
      diagnostics.push({ provider, ok: true, count: result.value.length, message: result.value.length ? `兜底找到 ${result.value.length} 张候选图` : "兜底无结果" });
    } else {
      diagnostics.push({ provider, ok: false, count: 0, message: result.reason?.message || `${provider} 兜底失败` });
    }
  });
  const seen = new Set();
  const images = [...primaryImages];
  for (const image of primaryImages) {
    imageDuplicateKeys(image).forEach((key) => seen.add(key));
  }
  for (const result of searches) {
    throwIfAborted(signal);
    if (result.status !== "fulfilled") continue;
    for (const image of rankImagesForQuery(result.value, query)) {
      if (isIrrelevantImageForQuery(image, query)) continue;
      const keys = imageDuplicateKeys(image);
      if (!image?.url || keys.some((key) => seen.has(key))) continue;
      keys.forEach((key) => seen.add(key));
      images.push(image);
      if (images.length >= limit) return images;
    }
  }
  return images;
}

async function searchPixabayImages(query, limit, signal, options = {}) {
  const apiKey = process.env.PIXABAY_API_KEY;
  if (!apiKey) return [];
  const results = [];
  const seen = new Set();
  const stockOptions = stockSearchOptions(options.aspectRatio);
  for (const variant of stockSearchQueries(query)) {
    const url = new URL("https://pixabay.com/api/");
    url.searchParams.set("key", apiKey);
    url.searchParams.set("q", variant);
    url.searchParams.set("image_type", "photo");
    url.searchParams.set("orientation", stockOptions.pixabayOrientation);
    url.searchParams.set("min_width", String(stockOptions.minWidth));
    url.searchParams.set("min_height", String(stockOptions.minHeight));
    url.searchParams.set("order", "popular");
    url.searchParams.set("safesearch", "true");
    url.searchParams.set("per_page", String(Math.min(30, Math.max(6, limit * 3))));
    url.searchParams.set("lang", /[\u4e00-\u9fff]/.test(variant) ? "zh" : "en");
    const response = await fetch(url, { headers: { "User-Agent": "AutoVideoEditor/1.0" }, signal });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload) throw new Error(`Pixabay 找图失败：${payload?.message || payload?.error || `HTTP ${response.status}`}`);
    for (const item of payload.hits || []) {
      const image = {
        id: item.id,
        title: item.tags || variant,
        url: item.largeImageURL || item.webformatURL,
        originalUrl: item.largeImageURL || item.webformatURL,
        thumbnail: item.previewURL || item.webformatURL,
        width: item.imageWidth || item.webformatWidth,
        height: item.imageHeight || item.webformatHeight,
        source: "Pixabay",
        attribution: item.user ? `Pixabay / ${item.user}` : "Pixabay",
        provider: "pixabay",
        sourceUrl: item.pageURL || ""
      };
      const keys = imageDuplicateKeys(image);
      if (!image.url || !/^https:\/\//i.test(image.url) || keys.some((key) => seen.has(key))) continue;
      keys.forEach((key) => seen.add(key));
      results.push(image);
      if (results.length >= limit) return results;
    }
  }
  return results;
}

async function searchPexelsImages(query, limit, signal, options = {}) {
  const apiKey = process.env.PEXELS_API_KEY;
  if (!apiKey) return [];
  const results = [];
  const seen = new Set();
  const stockOptions = stockSearchOptions(options.aspectRatio);
  for (const variant of stockSearchQueries(query)) {
    const url = new URL("https://api.pexels.com/v1/search");
    url.searchParams.set("query", variant);
    url.searchParams.set("per_page", String(Math.min(30, Math.max(6, limit * 3))));
    url.searchParams.set("orientation", stockOptions.pexelsOrientation);
    url.searchParams.set("size", "large");
    url.searchParams.set("locale", /[\u4e00-\u9fff]/.test(variant) ? "zh-CN" : "en-US");
    const response = await fetch(url, {
      headers: {
        "User-Agent": "AutoVideoEditor/1.0",
        Authorization: apiKey
      },
      signal
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload) throw new Error(`Pexels 找图失败：${payload?.error || `HTTP ${response.status}`}`);
    for (const item of payload.photos || []) {
      const image = {
        id: item.id,
        title: item.alt || variant,
        url: item.src?.large2x || item.src?.large || item.src?.original,
        originalUrl: item.src?.original || item.src?.large2x || item.src?.large,
        thumbnail: item.src?.medium || item.src?.small,
        width: item.width,
        height: item.height,
        source: "Pexels",
        attribution: item.photographer ? `Pexels / ${item.photographer}` : "Pexels",
        provider: "pexels",
        sourceUrl: item.url
      };
      const keys = imageDuplicateKeys(image);
      if (!image.url || !/^https:\/\//i.test(image.url) || keys.some((key) => seen.has(key))) continue;
      keys.forEach((key) => seen.add(key));
      results.push(image);
      if (results.length >= limit) return results;
    }
  }
  return results;
}

async function captureSceneImagesWithChrome(scenes, aspectRatio, signal) {
  throwIfAborted(signal);
  const chromePath = findChromeExecutable();
  if (!chromePath) throw new Error("没有找到本机 Chrome，无法使用截图取图");
  const chrome = await launchChromeForCapture(chromePath);
  let client;
  try {
    throwIfAborted(signal);
    client = await CdpClient.connect(chrome.wsUrl);
    const { sessionId, targetId } = await createCapturePage(client);
    await setupCapturePage(client, sessionId, signal);
    const captures = [];
    for (const scene of scenes) {
      throwIfAborted(signal);
      captures.push(await captureOneSceneImage(client, sessionId, scene, aspectRatio, signal));
    }
    await client.send("Target.closeTarget", { targetId }).catch(() => {});
    return captures;
  } finally {
    client?.close();
    chrome.process.kill("SIGTERM");
  }
}

async function captureOneSceneImage(client, sessionId, scene, aspectRatio, signal) {
  const sceneId = String(scene?.id || `scene-${scene?.index || crypto.randomUUID()}`);
  const queries = sceneScreenshotQueries(scene);
  let lastError = "";
  for (const query of queries) {
    throwIfAborted(signal);
    const images = await searchImages(query, 6, signal, { fast: true }).catch((error) => {
      lastError = error.message;
      return [];
    });
    const candidates = rankImagesForQuery(images, query)
      .filter((image) => isCleanScreenshotCandidate(image, scene))
      .slice(0, 4);
    for (const candidate of candidates) {
      throwIfAborted(signal);
      for (const url of imageCandidateUrls(candidate)) {
        throwIfAborted(signal);
        try {
          const capture = await captureRenderedImage(client, sessionId, url, candidate, signal);
          const cleanPath = await cleanScreenshotImage(capture.path, aspectRatio, signal);
          const dimensions = await probeImage(cleanPath);
          if (Math.min(dimensions.width, dimensions.height) < 320) {
            lastError = "截图图片尺寸太小";
            continue;
          }
          return {
            ok: true,
            sceneId,
            index: scene?.index,
            filename: safeOutputName(candidate.title || scene?.searchQuery || `scene-${scene?.index || "image"}`, ".jpg"),
            mimeType: "image/jpeg",
            data: fs.readFileSync(cleanPath).toString("base64"),
            width: dimensions.width,
            height: dimensions.height,
            title: candidate.title || query,
            source: candidate.source || "Chrome 截图",
            query,
            usedUrl: url,
            matchReason: screenshotMatchReason(candidate, scene, query)
          };
        } catch (error) {
          lastError = error.message || "截图候选图失败";
        }
      }
    }
  }
  return {
    ok: false,
    sceneId,
    index: scene?.index,
    error: lastError || "没有找到可截图导入的干净图片"
  };
}

function sceneScreenshotQueries(scene) {
  const primary = [
    ...(Array.isArray(scene?.searchQueries) ? scene.searchQueries : []),
    scene?.searchQuery,
    scene?.contextQuery,
    `${scene?.text || ""} 高清 实景 摄影 无水印`
  ];
  const context = [
    ...(Array.isArray(scene?.keywords) ? scene.keywords : []),
    ...(Array.isArray(scene?.contextKeywords) ? scene.contextKeywords : [])
  ].slice(0, 4).join(" ");
  return uniqueTerms([
    ...primary,
    `${context} 高清 实景 摄影 无水印`,
    `${domainFallbackForSceneText(`${scene?.text || ""}${scene?.contextText || ""}`)} 高清 实景 摄影`
  ])
    .map((query) => String(query || "").replace(/\s+/g, " ").trim().slice(0, 90))
    .filter((query) => query.length >= 2)
    .slice(0, 4);
}

function isCleanScreenshotCandidate(image, scene) {
  const text = `${image?.title || ""} ${image?.source || ""} ${scene?.excludeWords?.join(" ") || ""}`.toLowerCase();
  if (/logo|icon|svg|表情包|卡通|漫画|水印|低清|模糊/.test(text)) return false;
  if (isIrrelevantImageForQuery(image, `${scene?.text || ""} ${scene?.contextText || ""}`)) return false;
  if ((image?.width && image.width < 360) || (image?.height && image.height < 360)) return false;
  return imageCandidateUrls(image).length > 0;
}

function imageCandidateUrls(image) {
  const urls = [image?.originalUrl, image?.url, image?.thumbnail, image?.thumbUrl];
  const seen = new Set();
  return urls
    .map((url) => String(url || "").trim().replaceAll("&amp;", "&"))
    .filter((url) => /^https:\/\//i.test(url) && !/\.svg($|\?)/i.test(url))
    .filter((url) => {
      if (seen.has(url)) return false;
      seen.add(url);
      return true;
    });
}

function screenshotMatchReason(candidate, scene, query) {
  const keywords = uniqueTerms([...(scene?.keywords || []), ...(scene?.contextKeywords || [])]).slice(0, 3);
  const matched = keywords.filter((word) => `${candidate?.title || ""}${query}`.includes(word)).slice(0, 2);
  if (matched.length) return `截图匹配：${matched.join("、")}；已自动裁掉边缘杂边`;
  return "浏览器截图导入；已按当前文案和上下文筛选并裁边";
}

function domainFallbackForSceneText(text) {
  if (/园林|景观|庭院|绿化|公园|植物|山|自然/.test(text)) return "园林景观 公园 绿化";
  if (/机电|电气|机械|设备|电机|工程|工厂/.test(text)) return "机电设备 工程现场 工厂";
  if (/建筑|楼|道路|桥|施工|城市/.test(text)) return "城市建筑 工程现场";
  if (/学校|教育|学生|老师|课堂/.test(text)) return "学校 教育 学生 课堂";
  if (/能源|太阳能|光伏|电力|环保/.test(text)) return "新能源 环保 电力";
  return "真实生活 场景照片";
}

async function searchDuckDuckGoImages(query, limit, signal) {
  const homeUrl = new URL("https://duckduckgo.com/");
  homeUrl.searchParams.set("q", query);
  homeUrl.searchParams.set("iax", "images");
  homeUrl.searchParams.set("ia", "images");
  const headers = {
    "User-Agent": "Mozilla/5.0 AutoVideoEditor/1.0",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7"
  };
  const homeResponse = await fetch(homeUrl, { headers, signal });
  const html = await homeResponse.text();
  if (!homeResponse.ok) throw new Error("图片搜索失败");
  const vqd = extractDuckDuckGoToken(html);
  if (!vqd) throw new Error("图片搜索令牌读取失败");
  const imageUrl = new URL("https://duckduckgo.com/i.js");
  imageUrl.searchParams.set("l", "wt-wt");
  imageUrl.searchParams.set("o", "json");
  imageUrl.searchParams.set("q", query);
  imageUrl.searchParams.set("vqd", vqd);
  imageUrl.searchParams.set("f", ",,,");
  imageUrl.searchParams.set("p", "1");
  const response = await fetch(imageUrl, { headers: { ...headers, referer: homeUrl.toString() }, signal });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.results) throw new Error("图片搜索结果读取失败");
  return payload.results
    .map((item) => {
      const url = item.image || item.thumbnail;
      if (!url || !/^https:\/\//i.test(url)) return null;
      return {
        title: item.title || query,
        url,
        thumbnail: item.thumbnail,
        width: item.width,
        height: item.height,
        source: "DuckDuckGo Images"
      };
    })
    .filter(Boolean)
    .slice(0, limit);
}

async function searchOpenverseImages(query, limit, signal) {
  const url = new URL("https://api.openverse.org/v1/images/");
  url.searchParams.set("q", query);
  url.searchParams.set("page_size", String(Math.min(20, limit * 4)));
  url.searchParams.set("mature", "false");
  url.searchParams.set("extension", "jpg,png,webp");
  const response = await fetch(url, { headers: { "User-Agent": "AutoVideoEditor/1.0" }, signal });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error("Openverse 找图失败");
  return (payload.results || [])
    .map((item) => {
      const url = item.thumbnail || item.url;
      if (!url || !/^https:\/\//i.test(url)) return null;
      return {
        title: item.title || query,
        url,
        originalUrl: item.url,
        width: item.width,
        height: item.height,
        source: "Openverse"
      };
    })
    .filter(Boolean)
    .slice(0, limit);
}

async function searchWikipediaPageImages(query, limit, signal) {
  const searchUrl = new URL("https://zh.wikipedia.org/w/api.php");
  searchUrl.searchParams.set("action", "query");
  searchUrl.searchParams.set("list", "search");
  searchUrl.searchParams.set("srsearch", query);
  searchUrl.searchParams.set("srlimit", String(Math.min(5, limit)));
  searchUrl.searchParams.set("format", "json");
  searchUrl.searchParams.set("origin", "*");
  const searchResponse = await fetch(searchUrl, { headers: { "User-Agent": "AutoVideoEditor/1.0" }, signal });
  const searchPayload = await searchResponse.json().catch(() => null);
  if (!searchResponse.ok || !searchPayload?.query?.search?.length) return [];
  const pageIds = searchPayload.query.search.map((page) => page.pageid).join("|");
  const imageUrl = new URL("https://zh.wikipedia.org/w/api.php");
  imageUrl.searchParams.set("action", "query");
  imageUrl.searchParams.set("pageids", pageIds);
  imageUrl.searchParams.set("prop", "pageimages");
  imageUrl.searchParams.set("pithumbsize", "1600");
  imageUrl.searchParams.set("format", "json");
  imageUrl.searchParams.set("origin", "*");
  const imageResponse = await fetch(imageUrl, { headers: { "User-Agent": "AutoVideoEditor/1.0" }, signal });
  const imagePayload = await imageResponse.json().catch(() => null);
  if (!imageResponse.ok || !imagePayload?.query?.pages) return [];
  return Object.values(imagePayload.query.pages)
    .map((page) => {
      if (!page.thumbnail?.source) return null;
      return {
        title: page.title || query,
        url: page.thumbnail.source,
        width: page.thumbnail.width,
        height: page.thumbnail.height,
        source: "Wikipedia"
      };
    })
    .filter(Boolean)
    .slice(0, limit);
}

async function searchCommonsImages(query, limit, signal) {
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.searchParams.set("action", "query");
  url.searchParams.set("generator", "search");
  url.searchParams.set("gsrnamespace", "6");
  url.searchParams.set("gsrsearch", query);
  url.searchParams.set("gsrlimit", String(limit * 3));
  url.searchParams.set("prop", "imageinfo");
  url.searchParams.set("iiprop", "url|mime|size");
  url.searchParams.set("iiurlwidth", "1600");
  url.searchParams.set("format", "json");
  url.searchParams.set("origin", "*");

  const response = await fetch(url, { headers: { "User-Agent": "AutoVideoEditor/1.0" }, signal });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error("联网找图失败，请稍后再试");
  const pages = Object.values(payload.query?.pages || {});
  return pages
    .map((page) => {
      const info = page.imageinfo?.[0];
      if (!info?.url || !info?.mime?.startsWith("image/") || info.mime.includes("svg")) return null;
      if (info.size && info.size > 18 * 1024 * 1024) return null;
      if ((info.width && info.width < 360) || (info.height && info.height < 360)) return null;
      return {
        title: String(page.title || "").replace(/^File:/, ""),
        url: info.thumburl || info.url,
        originalUrl: info.url,
        width: info.width,
        height: info.height,
        source: "Wikimedia Commons"
      };
    })
    .filter(Boolean)
    .slice(0, limit);
}

async function probeDuration(filePath) {
  const output = await capture(ffprobePath, ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", filePath]);
  const duration = Number.parseFloat(output);
  return Number.isFinite(duration) ? duration : 0;
}

async function probeImage(filePath) {
  const output = await capture(ffprobePath, [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=width,height",
    "-of",
    "csv=p=0:s=x",
    filePath
  ]);
  const [width, height] = output.trim().split("x").map((value) => Number.parseInt(value, 10));
  if (!width || !height || width < 2 || height < 2) throw new Error("图片无法解码，已跳过");
  return { width, height };
}

async function fetchAndConvertImage(target) {
  const response = await fetch(target, {
    headers: {
      "User-Agent": "Mozilla/5.0 AutoVideoEditor/1.0",
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7"
    }
  });
  if (!response.ok) throw new Error("图片读取失败");
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.startsWith("image/") || contentType.includes("svg")) {
    throw new Error("图片格式不适合自动导入");
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 18 * 1024 * 1024) {
    throw new Error("图片过大或为空，已跳过");
  }
  return convertRemoteImage(bytes, contentType);
}

async function convertRemoteImage(bytes, contentType) {
  const id = crypto.randomUUID();
  const sourceExt = imageExtensionForContentType(contentType);
  const sourcePath = path.join(imageCacheDir, `${id}${sourceExt}`);
  const outputPath = path.join(imageCacheDir, `${id}.jpg`);
  fs.writeFileSync(sourcePath, bytes);
  await run(ffmpegPath, [
    "-y",
    "-i",
    sourcePath,
    "-frames:v",
    "1",
    "-vf",
    "scale=1600:1600:force_original_aspect_ratio=decrease",
    "-q:v",
    "3",
    outputPath
  ]);
  return outputPath;
}

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser"
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate)) || "";
}

function launchChromeForCapture(chromePath) {
  return new Promise((resolve, reject) => {
    const userDataDir = path.join(imageCacheDir, `chrome-capture-${crypto.randomUUID()}`);
    ensureDir(userDataDir);
    const child = spawn(chromePath, [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "--disable-gpu",
      "--hide-scrollbars",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-dev-shm-usage",
      "about:blank"
    ], { stdio: ["ignore", "ignore", "pipe"] });
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGTERM");
      reject(new Error("Chrome 启动超时，截图取图暂时不可用"));
    }, 12000);
    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      const match = text.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (!match || settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ process: child, wsUrl: match[1] });
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(new Error(`Chrome 启动失败：${error.message}`));
    });
    child.on("exit", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(new Error("Chrome 提前退出，截图取图暂时不可用"));
    });
  });
}

class CdpClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (!message.id || !this.pending.has(message.id)) return;
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message || "Chrome 调用失败"));
      else resolve(message.result || {});
    });
  }

  static connect(wsUrl) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(wsUrl);
      socket.addEventListener("open", () => resolve(new CdpClient(socket)), { once: true });
      socket.addEventListener("error", () => reject(new Error("无法连接 Chrome 截图服务")), { once: true });
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify(payload));
      setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error("Chrome 截图命令超时"));
      }, 15000);
    });
  }

  close() {
    try {
      this.socket.close();
    } catch {
      // Ignore close errors.
    }
  }
}

async function createCapturePage(client) {
  const { targetId } = await client.send("Target.createTarget", { url: "about:blank" });
  const attached = await client.send("Target.attachToTarget", { targetId, flatten: true });
  return { targetId, sessionId: attached.sessionId };
}

async function setupCapturePage(client, sessionId, signal) {
  throwIfAborted(signal);
  await client.send("Page.enable", {}, sessionId);
  await client.send("Runtime.enable", {}, sessionId);
  await client.send("Emulation.setDeviceMetricsOverride", {
    width: 1400,
    height: 1100,
    deviceScaleFactor: 1,
    mobile: false
  }, sessionId);
  const html = `<!doctype html>
    <html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">
    <style>
      html,body{margin:0;width:1400px;height:1100px;background:#f4f5f2;overflow:hidden;}
      #stage{width:1400px;height:1100px;display:flex;align-items:center;justify-content:center;}
      #target{display:block;max-width:1280px;max-height:980px;width:auto;height:auto;background:#fff;}
    </style></head>
    <body><div id="stage"><img id="target" alt=""></div>
    <script>
      window.showCaptureImage = (url) => new Promise((resolve) => {
        const image = document.getElementById('target');
        const done = (payload) => resolve(payload);
        const timer = setTimeout(() => done({ ok:false, error:'图片加载超时' }), 9000);
        image.onload = () => {
          clearTimeout(timer);
          const rect = image.getBoundingClientRect();
          done({
            ok: image.naturalWidth >= 360 && image.naturalHeight >= 300 && rect.width >= 220 && rect.height >= 180,
            naturalWidth: image.naturalWidth,
            naturalHeight: image.naturalHeight,
            rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            error: ''
          });
        };
        image.onerror = () => {
          clearTimeout(timer);
          done({ ok:false, error:'浏览器无法显示这张候选图' });
        };
        image.removeAttribute('src');
        image.src = url;
      });
  </script></body></html>`;
  await client.send("Page.navigate", { url: `data:text/html;charset=utf-8,${encodeURIComponent(html)}` }, sessionId);
  await waitForCapturePageReady(client, sessionId, signal);
}

async function waitForCapturePageReady(client, sessionId, signal) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 5000) {
    throwIfAborted(signal);
    const result = await client.send("Runtime.evaluate", {
      expression: "typeof window.showCaptureImage === 'function'",
      returnByValue: true
    }, sessionId).catch(() => null);
    if (result?.result?.value) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Chrome 截图页面初始化失败");
}

async function captureRenderedImage(client, sessionId, url, candidate, signal) {
  throwIfAborted(signal);
  const expression = `window.showCaptureImage(${JSON.stringify(url)})`;
  const evaluated = await client.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true
  }, sessionId);
  const value = evaluated.result?.value || {};
  if (!value.ok) throw new Error(value.error || "浏览器没有成功渲染候选图");
  throwIfAborted(signal);
  const rect = value.rect;
  const screenshot = await client.send("Page.captureScreenshot", {
    format: "jpeg",
    quality: 92,
    captureBeyondViewport: false,
    clip: {
      x: Math.max(0, rect.x),
      y: Math.max(0, rect.y),
      width: Math.max(10, rect.width),
      height: Math.max(10, rect.height),
      scale: 1
    }
  }, sessionId);
  const id = crypto.randomUUID();
  const outputPath = path.join(imageCacheDir, `${id}-chrome.jpg`);
  fs.writeFileSync(outputPath, Buffer.from(screenshot.data, "base64"));
  return {
    path: outputPath,
    title: candidate?.title || "",
    width: value.naturalWidth,
    height: value.naturalHeight
  };
}

async function cleanScreenshotImage(inputPath, aspectRatio, signal) {
  throwIfAborted(signal);
  const id = crypto.randomUUID();
  const outputPath = path.join(imageCacheDir, `${id}-clean.jpg`);
  const cropPercent = aspectRatio.width < aspectRatio.height ? 0.06 : 0.045;
  const cropScale = 1 - cropPercent * 2;
  await run(ffmpegPath, [
    "-y",
    "-i",
    inputPath,
    "-frames:v",
    "1",
    "-vf",
    `crop=iw*${cropScale}:ih*${cropScale}:iw*${cropPercent}:ih*${cropPercent},scale=1600:1600:force_original_aspect_ratio=decrease`,
    "-q:v",
    "3",
    outputPath
  ]);
  throwIfAborted(signal);
  return outputPath;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw new Error("已取消找图");
}

function writeSubtitles(script, outputPath, duration, ratio, settings) {
  const fontFamily = fontFamilies.has(settings?.fontFamily) ? settings.fontFamily : "PingFang SC";
  const fontSize = clampNumber(settings?.fontSize, 16, 72, 32);
  const outline = clampNumber(settings?.outline, 0, 6, 2);
  const color = assColor(settings?.color || "#ffffff");
  const x = Math.round((clampNumber(settings?.x, 8, 92, 50) / 100) * ratio.width);
  const y = Math.round((clampNumber(settings?.y, 8, 92, 82) / 100) * ratio.height);
  const maxChars = subtitleLineLength(ratio, fontSize);
  const sentences = splitScript(script, ratio, fontSize);
  const per = duration / sentences.length;
  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${ratio.width}`,
    `PlayResY: ${ratio.height}`,
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,${fontFamily},${fontSize},${color},&H000000FF,&H90000000,&H00000000,0,0,0,0,100,100,0,0,1,${outline},0,5,60,60,60,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
  ];
  const blocks = sentences.map((sentence, index) => {
    const start = index * per;
    const end = Math.min(duration, (index + 1) * per - 0.08);
    return `Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},Default,,0,0,0,,{\\q2\\fs${fontSize}\\pos(${x},${y})}${escapeAssText(singleLineSubtitle(sentence, maxChars))}`;
  });
  fs.writeFileSync(outputPath, [...header, ...blocks].join("\n"), "utf8");
}

function writeSubtitleSegments(segments, outputPath, duration, ratio, settings) {
  const fontFamily = fontFamilies.has(settings?.fontFamily) ? settings.fontFamily : "PingFang SC";
  const fontSize = clampNumber(settings?.fontSize, 16, 72, 32);
  const outline = clampNumber(settings?.outline, 0, 6, 2);
  const color = assColor(settings?.color || "#ffffff");
  const x = Math.round((clampNumber(settings?.x, 8, 92, 50) / 100) * ratio.width);
  const y = Math.round((clampNumber(settings?.y, 8, 92, 82) / 100) * ratio.height);
  const maxChars = subtitleLineLength(ratio, fontSize);
  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${ratio.width}`,
    `PlayResY: ${ratio.height}`,
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,${fontFamily},${fontSize},${color},&H000000FF,&H90000000,&H00000000,0,0,0,0,100,100,0,0,1,${outline},0,5,60,60,60,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
  ];
  const blocks = segments.map((segment) => {
    const start = clampNumber(segment.start, 0, duration, 0);
    const end = clampNumber(segment.end, start + 0.1, duration, start + 1);
    return `Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},Default,,0,0,0,,{\\q2\\fs${fontSize}\\pos(${x},${y})}${escapeAssText(singleLineSubtitle(segment.text, maxChars))}`;
  });
  fs.writeFileSync(outputPath, [...header, ...blocks].join("\n"), "utf8");
}

async function writePauseAlignedSubtitles(script, voicePath, outputPath, duration, ratio, settings) {
  const captions = splitScript(script, ratio, settings?.fontSize || 32);
  const speechSegments = await detectSpeechSegments(voicePath, duration);
  const aligned = alignCaptionsToSpeech(captions, speechSegments, duration);
  writeSubtitleSegments(aligned, outputPath, duration, ratio, settings);
}

async function detectSpeechSegments(filePath, duration, options = {}) {
  const noise = String(options.noise || "-35dB");
  const silenceDuration = clampNumber(options.silenceDuration, 0.12, 1.2, 0.35);
  const output = await captureCombined(ffmpegPath, [
    "-hide_banner",
    "-i",
    filePath,
    "-af",
    `silencedetect=noise=${noise}:d=${silenceDuration}`,
    "-f",
    "null",
    "-"
  ]);
  const silences = [];
  const startPattern = /silence_start:\s*([0-9.]+)/g;
  const endPattern = /silence_end:\s*([0-9.]+)/g;
  const starts = [];
  const ends = [];
  let match;
  while ((match = startPattern.exec(output))) starts.push(Number(match[1]));
  while ((match = endPattern.exec(output))) ends.push(Number(match[1]));
  for (let index = 0; index < starts.length; index += 1) {
    const start = starts[index];
    const end = ends[index] ?? duration;
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) silences.push({ start, end });
  }
  const speech = [];
  let cursor = 0;
  for (const silence of silences) {
    if (silence.start - cursor >= 0.25) speech.push({ start: cursor, end: silence.start });
    cursor = Math.max(cursor, silence.end);
  }
  if (duration - cursor >= 0.25) speech.push({ start: cursor, end: duration });
  return mergeShortSpeechSegments(speech.length ? speech : [{ start: 0, end: duration }], 0.75);
}

function mergeShortSpeechSegments(segments, minDuration) {
  const merged = [];
  for (const segment of segments) {
    if (!merged.length || segment.end - segment.start >= minDuration) {
      merged.push({ ...segment });
    } else {
      merged[merged.length - 1].end = segment.end;
    }
  }
  return merged;
}

function alignCaptionsToSpeech(captions, speechSegments, duration) {
  const cleanCaptions = captions.map((text) => String(text || "").trim()).filter(Boolean);
  if (!cleanCaptions.length) return [];
  if (!speechSegments.length) return distributeCaptionsByWeight(cleanCaptions, 0, duration);
  if (speechSegments.length === cleanCaptions.length) {
    return cleanCaptions.map((text, index) => ({ text, start: speechSegments[index].start, end: speechSegments[index].end }));
  }
  if (speechSegments.length > cleanCaptions.length) {
    const grouped = groupSpeechSegments(speechSegments, cleanCaptions.length);
    return cleanCaptions.map((text, index) => ({ text, start: grouped[index].start, end: grouped[index].end }));
  }
  const result = [];
  const totalWeight = cleanCaptions.reduce((sum, text) => sum + Math.max(4, captionLength(text)), 0);
  let captionIndex = 0;
  for (let segmentIndex = 0; segmentIndex < speechSegments.length; segmentIndex += 1) {
    const remainingSegments = speechSegments.length - segmentIndex;
    const remainingCaptions = cleanCaptions.length - captionIndex;
    const count = segmentIndex === speechSegments.length - 1
      ? remainingCaptions
      : Math.max(1, Math.round((remainingCaptions / remainingSegments)));
    const captionsForSegment = cleanCaptions.slice(captionIndex, captionIndex + count);
    result.push(...distributeCaptionsByWeight(captionsForSegment, speechSegments[segmentIndex].start, speechSegments[segmentIndex].end, totalWeight));
    captionIndex += count;
  }
  return result;
}

function groupSpeechSegments(segments, targetCount) {
  const groups = [];
  const perGroup = segments.length / targetCount;
  for (let index = 0; index < targetCount; index += 1) {
    const startIndex = Math.floor(index * perGroup);
    const endIndex = Math.max(startIndex, Math.floor((index + 1) * perGroup) - 1);
    groups.push({ start: segments[startIndex].start, end: segments[Math.min(endIndex, segments.length - 1)].end });
  }
  return groups;
}

function distributeCaptionsByWeight(captions, start, end) {
  const span = Math.max(0.2, end - start);
  const totalWeight = captions.reduce((sum, text) => sum + Math.max(4, captionLength(text)), 0);
  let cursor = start;
  return captions.map((text, index) => {
    const duration = index === captions.length - 1 ? end - cursor : span * (Math.max(4, captionLength(text)) / totalWeight);
    const segment = { text, start: cursor, end: Math.min(end, cursor + Math.max(0.18, duration)) };
    cursor = segment.end;
    return segment;
  });
}

function splitScript(script, ratio = aspectRatios["9:16"], fontSize = 32) {
  const normalized = script.replace(/\r/g, "").replace(/[ \t]+/g, " ").trim();
  if (!normalized) return [" "];
  const maxChars = subtitleSegmentLimit(ratio, fontSize);
  const parts = normalized
    .split(/\n+/)
    .flatMap((block) => splitByStrongPause(block))
    .flatMap((part) => splitBySoftPause(part, ratio, fontSize))
    .map((part) => part.trim())
    .filter(Boolean);
  return mergeShortCaptionParts(parts, maxChars);
}

function splitTtsText(text, maxChars) {
  const normalized = String(text || "").replace(/\r/g, "").replace(/[ \t]+/g, " ").trim();
  if (!normalized) return [];
  const source = normalized
    .split(/\n+/)
    .flatMap((block) => block.match(/[^。！？.!?；;]+[。！？.!?；;]?/g) || [block])
    .map((part) => part.trim())
    .filter(Boolean);
  const chunks = [];
  for (const part of source) {
    let current = "";
    const units = part.match(/[^，,、：:]+[，,、：:]?/g) || [part];
    for (const unit of units.map((item) => item.trim()).filter(Boolean)) {
      const next = `${current}${unit}`;
      if (current && captionLength(next) > maxChars) {
        chunks.push(current);
        current = unit;
      } else {
        current = next;
      }
    }
    if (current) chunks.push(current);
  }
  return chunks.flatMap((chunk) => {
    if (captionLength(chunk) <= maxChars) return [chunk];
    const result = [];
    let cursor = 0;
    const chars = Array.from(chunk);
    while (cursor < chars.length) {
      result.push(chars.slice(cursor, cursor + maxChars).join(""));
      cursor += maxChars;
    }
    return result;
  });
}

function buildImageScenes(script, ratio, fontSize) {
  const captions = splitScript(script, ratio, fontSize).filter((item) => item.trim() && item.trim() !== " ");
  const source = captions.length ? captions : [script.trim()];
  const theme = analyzeScriptTheme(script);
  const groupSize = source.length <= 2 ? 1 : 3;
  const groups = [];
  for (let index = 0; index < source.length; index += groupSize) {
    groups.push(source.slice(index, index + groupSize));
  }
  if (groups.length > 1 && groups.at(-1).length === 1 && groups.at(-2).length < 3) {
    groups.at(-2).push(...groups.pop());
  }
  return groups.slice(0, 30).map((group, index, allGroups) => imageSceneFromCaptions(group, index, ratio, allGroups, theme));
}

function imageSceneFromCaptions(captions, index, ratio, allGroups = [], theme = analyzeScriptTheme("")) {
  const text = captions.join("");
  const previousText = allGroups[index - 1]?.join("") || "";
  const nextText = allGroups[index + 1]?.join("") || "";
  const contextText = [previousText, nextText].filter(Boolean).join("");
  const keywords = sceneKeywords(text);
  const contextKeywords = sceneKeywords(contextText);
  const themeKeywords = theme.primaryKeywords || theme.keywords || [];
  const lowVisual = isLowVisualScene(text, keywords, theme);
  const mergedKeywords = uniqueTerms([...(lowVisual ? themeKeywords : keywords), ...themeKeywords, ...contextKeywords]);
  const primary = (lowVisual ? theme.primary : keywords[0]) || theme.primary || mergedKeywords[0] || compactSceneText(text).slice(0, 16) || "视频配图";
  const supporting = uniqueTerms([...(lowVisual ? themeKeywords.slice(1) : keywords.slice(1)), ...contextKeywords, ...themeKeywords]).slice(0, 4).join(" ");
  const ratioHint = ratio.width < ratio.height ? "主体居中 可裁竖屏" : ratio.width === ratio.height ? "主体居中 方图构图" : "横屏构图";
  const styleWords = "高清 实景 摄影 无水印";
  const moodKeywords = sceneMoodKeywords(text);
  const visualStyleKeywords = uniqueTerms(["摄影", "高清", "真实感", "光影", ratio.width < ratio.height ? "竖屏构图" : "构图参考", ...moodKeywords]).slice(0, 6);
  const pinterestQuery = uniqueTerms([
    theme.primary,
    ...themeKeywords.slice(0, 3),
    primary,
    supporting,
    theme.fallbackQuery || domainFallbackForSceneText(`${text}${contextText}`),
    ...visualStyleKeywords
  ]).join(" ").slice(0, 110);
  const sceneFirstQueries = [
    [primary, supporting, theme.primary, styleWords].filter(Boolean).join(" "),
    [keywords.slice(0, 4).join(" "), theme.primary, styleWords].filter(Boolean).join(" "),
    [primary, contextKeywords.slice(0, 2).join(" "), "真实照片 高清"].filter(Boolean).join(" "),
    [theme.primary, primary, supporting, styleWords].filter(Boolean).join(" "),
    [theme.searchQuery, styleWords].filter(Boolean).join(" ")
  ];
  const themeFirstQueries = [
    [theme.searchQuery, styleWords].filter(Boolean).join(" "),
    [theme.primary, primary, supporting, styleWords].filter(Boolean).join(" "),
    [theme.fallbackQuery, contextKeywords.slice(0, 2).join(" "), "真实照片 高清"].filter(Boolean).join(" "),
    [mergedKeywords.slice(0, 4).join(" "), styleWords].filter(Boolean).join(" ")
  ];
  const searchQueries = uniqueTerms(lowVisual ? themeFirstQueries : sceneFirstQueries).map((query) => query.slice(0, 90));
  return {
    id: `scene-${index + 1}`,
    index: index + 1,
    text,
    captions,
    keywords,
    theme,
    sceneUsesThemeFallback: lowVisual,
    contextText,
    contextKeywords,
    searchQuery: lowVisual
      ? [theme.searchQuery || theme.primary, supporting, styleWords].filter(Boolean).join(" ").slice(0, 90)
      : [primary, supporting, theme.primary, styleWords].filter(Boolean).join(" ").slice(0, 90),
    searchQueries,
    contextQuery: [theme.primary, contextKeywords.slice(0, 3).join(" "), primary, "高清 实景"].filter(Boolean).join(" ").slice(0, 90),
    pinterestQuery,
    visualStyleKeywords,
    moodKeywords,
    excludeWords: uniqueTerms(["卡通", "表情包", "水印", "logo", "低清", "模糊", "截图", ...(theme.excludeWords || [])]),
    visualHint: `${primary}相关画面，画质清晰，${ratioHint}`,
    matchReason: lowVisual
      ? `这段偏旁白/状态，已按全文摘要兜底找图：${theme.summaryText || theme.summary || primary}`
      : `优先匹配本段：${primary}；全文摘要只作为过滤和兜底`,
    status: "待搜索"
  };
}

function analyzeScriptTheme(script) {
  const clean = compactSceneText(script);
  const profiles = [
    {
      id: "garden",
      label: "中国园林",
      pattern: /中国园林|苏州园林|拙政园|留园|园林|庭院|中式庭院|假山|山水|亭台|园林景观|园林失败|自然/,
      keywords: ["中国园林", "苏州园林", "中式庭院", "园林景观", "假山", "山水", "亭台", "借景", "窗景"],
      visualKeywords: ["中式庭院", "古典园林", "假山池塘", "亭台楼阁", "园林小径", "窗户借景", "漏窗框景"],
      fallbackQuery: "中国古典园林 苏州园林 中式庭院 假山 山水",
      excludeWords: ["婴儿", "儿童特写", "鸟", "义肢", "蛋糕", "咖啡", "时尚人像", "写真"]
    },
    {
      id: "eldercare",
      label: "养老康养",
      pattern: /养老|康养|老人|老年|长者|护理院|养老院|适老|陪护|照护|退休|银发|社区食堂/,
      keywords: ["养老服务", "老年生活", "康养社区", "养老院", "适老化", "护理照护", "银发生活"],
      visualKeywords: ["老人生活", "养老院环境", "护理陪护", "康养社区", "适老空间", "社区养老"],
      fallbackQuery: "养老服务 老年生活 康养社区 护理陪护",
      excludeWords: ["机电", "工厂", "机械", "施工", "鸟", "蛋糕", "咖啡"]
    },
    {
      id: "mechanical",
      label: "工业机电",
      pattern: /机电|电气|机械|设备|电机|工程|工厂|工业|安装/,
      keywords: ["机电设备", "工业设备", "电气工程", "机械设备", "工厂现场"],
      visualKeywords: ["工业设备", "电气工程现场", "机械设备", "工厂车间", "机电安装"],
      fallbackQuery: "工业机电设备 电气工程 工厂现场",
      excludeWords: ["婴儿", "鸟", "蛋糕", "花朵"]
    },
    {
      id: "renovation",
      label: "装修施工",
      pattern: /装修|水路|水电|施工|开槽|布管|漏水|返工|砸砖|工地/,
      keywords: ["装修施工", "水电施工", "水路改造", "施工现场", "家装工地"],
      visualKeywords: ["家装工地", "水电施工", "开槽布管", "装修现场", "施工细节"],
      fallbackQuery: "装修施工 水电改造 家装工地",
      excludeWords: ["婴儿", "鸟", "蛋糕", "风景"]
    },
    {
      id: "architecture",
      label: "建筑城市",
      pattern: /建筑|楼房|城市|道路|桥梁|施工现场|商业区|小区/,
      keywords: ["城市建筑", "建筑外立面", "道路桥梁", "施工现场"],
      visualKeywords: ["城市建筑", "建筑外立面", "道路桥梁", "施工现场", "城市空间"],
      fallbackQuery: "城市建筑 道路桥梁 建筑摄影",
      excludeWords: ["婴儿", "鸟", "蛋糕"]
    },
    {
      id: "education",
      label: "教育课堂",
      pattern: /教育|学校|学生|老师|教授|课堂|校园/,
      keywords: ["教育课堂", "学校学生", "大学课堂", "教授讲课"],
      visualKeywords: ["大学课堂", "校园环境", "教授讲课", "学生课堂", "教育场景"],
      fallbackQuery: "教育课堂 学校学生 教授讲课",
      excludeWords: ["义肢", "蛋糕", "鸟"]
    },
    {
      id: "nature",
      label: "自然景观",
      pattern: /自然|植物|森林|山|河|湖|花|草地|风景/,
      keywords: ["自然风景", "植物景观", "森林山水", "户外摄影"],
      visualKeywords: ["自然风景", "森林山水", "植物景观", "户外摄影", "自然光影"],
      fallbackQuery: "自然风景 植物景观 户外摄影",
      excludeWords: ["义肢", "蛋糕"]
    }
  ];
  const scored = profiles
    .map((profile) => {
      const direct = profile.pattern.test(clean) ? 8 : 0;
      const hits = profile.keywords.reduce((sum, keyword) => sum + (clean.includes(keyword) ? 3 : 0), 0);
      return { profile, score: direct + hits };
    })
    .sort((a, b) => b.score - a.score);
  const best = scored[0]?.score > 0 ? scored[0].profile : null;
  const domain = best || {
    id: "general",
    label: "真实生活场景",
    keywords: uniqueTerms([...domainTerms(clean), ...sceneKeywords(clean)]).slice(0, 6),
    visualKeywords: uniqueTerms([...domainTerms(clean), ...sceneKeywords(clean), domainFallbackForSceneText(clean)]).slice(0, 6),
    fallbackQuery: domainFallbackForSceneText(clean),
    excludeWords: ["卡通", "表情包", "logo", "水印"]
  };
  const locationKeywords = uniqueTerms([
    ...(clean.match(/[\u4e00-\u9fff]{2,4}(?:园|市|区|县|山|湖|河|桥|城|街|村|镇)/g) || []),
    ...(clean.match(/苏州|杭州|北京|上海|广州|深圳|南京|成都|中国/g) || [])
  ]).slice(0, 4);
  const keywords = uniqueTerms([...locationKeywords, ...(domain.keywords || [])]).slice(0, 8);
  const visualKeywords = uniqueTerms([...(domain.visualKeywords || []), ...keywords, domain.fallbackQuery]).slice(0, 10);
  const primary = keywords[0] || domain.label || "视频配图";
  const searchQuery = uniqueTerms([primary, ...keywords.slice(1, 5), domain.fallbackQuery]).join(" ").slice(0, 90);
  const summarySubjects = uniqueTerms([domain.label, ...locationKeywords, ...keywords.slice(0, 4)]).slice(0, 5).join("、");
  const summaryVisuals = visualKeywords.slice(0, 5).join("、");
  const summaryText = summarySubjects
    ? `这篇文案主要讲${summarySubjects}，画面重点是${summaryVisuals || domain.fallbackQuery}。`
    : `这篇文案主要需要${domain.fallbackQuery || "真实生活场景"}相关配图。`;
  return {
    id: domain.id,
    label: domain.label,
    summary: [domain.label, locationKeywords.join("、")].filter(Boolean).join(" / "),
    summaryText,
    primary,
    keywords,
    primaryKeywords: keywords,
    visualKeywords,
    negativeKeywords: domain.excludeWords || [],
    fallbackQuery: domain.fallbackQuery,
    searchQuery,
    excludeWords: domain.excludeWords || []
  };
}

function isLowVisualScene(text, keywords, theme) {
  const clean = compactSceneText(text);
  if (!clean) return true;
  const themeTerms = theme?.keywords || [];
  const hasThemeHit = themeTerms.some((term) => clean.includes(term));
  const hasDomainHit = domainTerms(clean).length > 0;
  if (hasThemeHit || hasDomainHit) return false;
  if (captionLength(clean) <= 18) return true;
  if (/说|看|笑|觉得|知道|后来|如果|为什么|答案|其实|只是|那么|于是|开始|终于|突然|时候|学生|教授|游客/.test(clean) && themeTerms.length) return true;
  return (keywords || []).length <= 1 && themeTerms.length > 0;
}

function sceneMoodKeywords(text) {
  const moods = [];
  if (/压抑|憋屈|沉闷|失败|问题|焦虑|紧张/.test(text)) moods.push("压抑感", "冷色调");
  if (/震撼|厉害|强大|惊人|宏大/.test(text)) moods.push("震撼", "强对比");
  if (/干净|清晰|整洁|专业/.test(text)) moods.push("干净", "专业");
  if (/自然|园林|山水|植物|公园/.test(text)) moods.push("自然", "生活化");
  if (/施工|机电|工程|装修|设备/.test(text)) moods.push("工业", "现场感");
  return uniqueTerms(moods).slice(0, 4);
}

function stockSearchQueries(query) {
  const clean = String(query || "").replace(/\s+/g, " ").trim();
  const english = englishStockQuery(clean);
  return uniqueTerms([clean, english, `${english} photo`, `${english} real photography`])
    .map((item) => item.slice(0, 90))
    .filter((item) => item.length >= 2)
    .slice(0, 4);
}

function stockSearchOptions(aspectRatio = "9:16") {
  if (aspectRatio === "16:9") {
    return { pixabayOrientation: "horizontal", pexelsOrientation: "landscape", minWidth: 1280, minHeight: 720 };
  }
  if (aspectRatio === "1:1") {
    return { pixabayOrientation: "all", pexelsOrientation: "square", minWidth: 900, minHeight: 900 };
  }
  return { pixabayOrientation: "vertical", pexelsOrientation: "portrait", minWidth: 720, minHeight: 1280 };
}

function imageDuplicateKeys(image) {
  const keys = [];
  const provider = String(image?.provider || image?.source || "image").toLowerCase().replace(/\s+/g, "-");
  const id = image?.id || image?.imageId || image?.photoId;
  if (id) keys.push(`${provider}:id:${id}`);
  for (const rawUrl of [image?.usedUrl, image?.sourceUrl, image?.originalUrl, image?.url, image?.thumbnail, image?.thumbUrl]) {
    const key = canonicalImageUrlKey(rawUrl);
    if (key) keys.push(`url:${key}`);
  }
  const title = String(image?.title || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (title && image?.width && image?.height) keys.push(`title:${provider}:${title}:${image.width}x${image.height}`);
  return [...new Set(keys.filter(Boolean))];
}

function canonicalImageUrlKey(rawUrl) {
  const value = String(rawUrl || "").trim().replaceAll("&amp;", "&");
  if (!value) return "";
  try {
    const url = new URL(value);
    url.hash = "";
    ["w", "h", "width", "height", "fit", "crop", "auto", "cs", "fm", "q", "ixid", "ixlib", "dl", "download", "utm_source", "utm_medium", "utm_campaign", "dpr"].forEach((param) => url.searchParams.delete(param));
    return `${url.hostname.replace(/^www\./, "")}${url.pathname}${url.search}`.toLowerCase();
  } catch {
    return value.toLowerCase();
  }
}

function englishStockQuery(text) {
  const pairs = [
    [/窗户|窗景|借景|漏窗|框景/, "Chinese garden view through window"],
    [/养老|康养|养老院|护理院|照护|陪护|适老/, "elderly care senior living nursing home"],
    [/老人|老年|长者|退休|银发/, "elderly people senior lifestyle"],
    [/苏州|园林|庭院|景观|山水|假山|绿化|公园|花园/, "Chinese classical garden landscape"],
    [/机电|电气|机械|设备|电机|工程|工厂|工业/, "industrial mechanical electrical equipment"],
    [/装修|水路|水电|施工|开槽|布管|漏水|返工|砸砖/, "home renovation plumbing construction"],
    [/建筑|楼房|城市|道路|桥梁|施工现场/, "architecture construction site"],
    [/教育|学校|学生|老师|课堂|教授/, "education classroom students"],
    [/能源|太阳能|光伏|电力|环保|新能源/, "renewable energy solar power"],
    [/农业|乡村|田地|农村/, "rural agriculture countryside"],
    [/家庭|生活|室内|房间/, "home lifestyle interior"],
    [/科技|互联网|软件|数据/, "technology digital data"],
    [/自然|植物|森林|山|河|湖/, "nature landscape"]
  ];
  const matches = pairs.filter(([pattern]) => pattern.test(text)).map(([, value]) => value);
  if (matches.length) return uniqueTerms(matches).join(" ");
  if (/[\u4e00-\u9fff]/.test(text)) return `${domainFallbackForSceneText(text)} real photo`;
  return text || "real life photo";
}

function sceneKeywords(text) {
  const clean = compactSceneText(text);
  const terms = [...domainTerms(clean)];
  const withoutStopWords = removeSceneStopWords(clean);
  const runs = withoutStopWords.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const run of runs) {
    if (run.length <= 8) terms.push(run);
    for (let size = Math.min(4, run.length); size >= 2; size -= 1) {
      for (let index = 0; index <= run.length - size; index += 1) {
        const term = run.slice(index, index + size);
        if (!/^[的是了和与及在把被对就都也很更最]+$/.test(term)) terms.push(term);
      }
    }
  }
  const latin = clean.match(/[a-zA-Z][a-zA-Z0-9-]{2,}/g) || [];
  if (latin.length) terms.push(latin.slice(0, 4).join(" "));
  return uniqueTerms(terms).slice(0, 6);
}

function compactSceneText(value) {
  return String(value || "")
    .replace(/[，,。！？!?；;：:“”"‘’'（）()【】\[\]{}<>《》]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function removeSceneStopWords(value) {
  const stopWords = [
    "这是", "这个", "那个", "这些", "那些", "一种", "一个", "我们", "你们", "他们", "她们", "它们",
    "可以", "需要", "进行", "使用", "通过", "因为", "所以", "但是", "不过", "同时", "而且", "如果",
    "就是", "为了", "以及", "已经", "现在", "很多", "没有", "不会", "不是", "还是", "比较",
    "的", "是", "了", "和", "与", "及", "在", "把", "被", "对", "就", "都", "也", "很", "更", "最"
  ];
  return stopWords
    .sort((a, b) => b.length - a.length)
    .reduce((text, word) => text.replaceAll(word, " "), value)
    .replace(/\s+/g, " ")
    .trim();
}

function uniqueTerms(terms) {
  const seen = new Set();
  const result = [];
  for (const term of terms.map((item) => String(item || "").trim()).filter(Boolean)) {
    if (term.length < 2 || seen.has(term)) continue;
    if (result.some((existing) => existing.includes(term) && existing.length <= term.length + 1)) continue;
    seen.add(term);
    result.push(term);
  }
  return result;
}

function splitByStrongPause(text) {
  return text.match(/[^。！？.!?；;]+[。！？.!?；;]?/g) || [text];
}

function splitBySoftPause(text, ratio, fontSize) {
  const clean = text.trim();
  if (!clean) return [];
  const maxChars = subtitleSegmentLimit(ratio, fontSize);
  if (captionLength(clean) <= maxChars) return [clean];
  const units = clean.match(/[^，,、；;：:]+[，,、；;：:]?/g) || [clean];
  const chunks = [];
  let current = "";
  for (const unit of units.map((item) => item.trim()).filter(Boolean)) {
    const next = `${current}${unit}`;
    if (current && captionLength(next) > maxChars) {
      chunks.push(current);
      current = unit;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks.flatMap((chunk) => splitVeryLongCaption(chunk, maxChars));
}

function splitVeryLongCaption(text, maxChars) {
  if (captionLength(text) <= maxChars) return [text];
  const breakWords = ["因为", "所以", "但是", "不过", "然而", "然后", "而且", "同时", "如果", "可以", "需要", "就是", "以及", "并且", "或者", "只有", "才会", "不是", "没有"];
  const result = [];
  let remaining = text;
  while (captionLength(remaining) > maxChars && result.length < 20) {
    const index = avoidShortCaptionTail(remaining, bestSpeechBreakIndex(remaining, maxChars, breakWords), maxChars);
    if (index <= 0 || index >= remaining.length) break;
    result.push(remaining.slice(0, index).trim());
    remaining = remaining.slice(index).trim();
  }
  if (remaining) result.push(remaining);
  return result;
}

function mergeShortCaptionParts(parts, maxChars) {
  const result = [];
  for (const part of parts) {
    const previous = result[result.length - 1];
    const combined = previous ? `${previous}${part}` : part;
    const previousHasStrongEnd = /[。！？!?；;]$/.test(previous || "");
    if (!previousHasStrongEnd && previous && captionLength(previous) <= Math.max(3, Math.floor(maxChars * 0.45)) && captionLength(combined) <= maxChars) {
      result[result.length - 1] = combined;
    } else {
      result.push(part);
    }
  }
  return result;
}

function avoidShortCaptionTail(text, index, maxChars) {
  const tailLength = captionLength(text.slice(index));
  if (tailLength >= 4) return index;
  const min = Math.max(2, Math.floor(maxChars * 0.45));
  const balanced = Math.max(min, Math.min(maxChars - 1, Math.floor(captionLength(text) / 2)));
  return protectCaptionBreak(text, balanced, min, maxChars);
}

function bestSemanticBreakIndex(text, target, words) {
  const min = Math.max(2, Math.floor(target * 0.45));
  const max = Math.min(text.length - 2, target);
  let best = -1;
  for (const word of words) {
    let start = text.indexOf(word, min);
    while (start !== -1 && start <= max) {
      if (start > min) best = start;
      start = text.indexOf(word, start + word.length);
    }
  }
  return best;
}

function bestSpeechBreakIndex(text, target, words) {
  const min = Math.max(2, Math.floor(target * 0.45));
  const punctuationIndex = findLastBreakBefore(text, /[，,、；;：:]/g, target, min);
  if (punctuationIndex > 0) return punctuationIndex;
  const semanticIndex = bestSemanticBreakIndex(text, target, words);
  if (semanticIndex > 0) return semanticIndex;
  const rhythmWords = ["的", "了", "着", "过", "和", "与", "及", "在", "把", "被", "对", "能", "会", "将", "为", "让", "给", "中", "上", "下", "后", "前", "时", "里", "内"];
  for (let index = Math.min(text.length - 2, target - 1); index >= min; index -= 1) {
    if (rhythmWords.includes(text[index])) return protectCaptionBreak(text, index + 1, min, target);
  }
  const fallback = Math.min(text.length - 1, Math.max(min, target));
  if ("的了着过".includes(text[fallback])) {
    return protectCaptionBreak(text, Math.max(min, Math.floor(fallback * 0.68)), min, target);
  }
  return protectCaptionBreak(text, fallback, min, target);
}

function protectCaptionBreak(text, index, min, target) {
  const protectedPatterns = [/第[一二三四五六七八九十百千万0-9]+步/g, /[0-9]+%的[\u4e00-\u9fff]{1,4}/g];
  for (const pattern of protectedPatterns) {
    let match;
    while ((match = pattern.exec(text))) {
      const start = match.index;
      const end = start + match[0].length;
      if (index > start && index < end) {
        if (end <= target + 3 && end < text.length) return end;
        if (start >= min) return start;
      }
    }
  }
  const protectedWords = [
    "知道", "看到", "觉得", "出来", "进去", "里面", "外面", "这里", "那里", "这个", "那个",
    "这些", "那些", "什么", "为什么", "怎么样", "没有", "不是", "就是", "但是", "所以",
    "因为", "然后", "而且", "如果", "需要", "可以", "几个人", "一个人", "很多人", "少数人",
    "中国", "学生", "老师", "园林", "机电", "第一步", "第二步", "第三步", "第四步",
    "装修水路", "做错了", "返工", "漏水", "砸砖", "前期定位", "开槽", "布管",
    "外国游客", "外国", "游客", "德国教授", "中国学生", "假山", "英语", "国游客",
    "越来越", "这些年", "我越来越", "越来越觉得", "觉得憋屈", "可这些年", "每个答案"
  ];
  for (const word of protectedWords) {
    let start = text.indexOf(word);
    while (start !== -1) {
      const end = start + word.length;
      if (index > start && index < end) {
        if (start >= min) return start;
        if (end <= target + 2 && end < text.length) return end;
      }
      start = text.indexOf(word, start + 1);
    }
  }
  return index;
}

function findLastBreakBefore(text, pattern, max, min) {
  let match;
  let best = -1;
  while ((match = pattern.exec(text))) {
    const index = match.index + match[0].length;
    if (index >= min && index <= max) best = index;
  }
  return best;
}

function formatSrtTime(value) {
  const ms = Math.max(0, Math.round(value * 1000));
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const millis = ms % 1000;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${String(millis).padStart(3, "0")}`;
}

function formatAssTime(value) {
  const ms = Math.max(0, Math.round(value * 1000));
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const centiseconds = Math.floor((ms % 1000) / 10);
  return `${hours}:${pad(minutes)}:${pad(seconds)}.${String(centiseconds).padStart(2, "0")}`;
}

function estimateDuration(text) {
  const chineseChars = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const otherWords = text.replace(/[\u4e00-\u9fff]/g, " ").trim().split(/\s+/).filter(Boolean).length;
  return Math.max(5, chineseChars / 4.2 + otherWords / 2.3);
}

function buildImageFilter(ratio, duration, mediaSetting) {
  const motion = imageMotions.has(mediaSetting?.motion) ? mediaSetting.motion : "still";
  const fit = mediaSetting?.fit === "contain" ? "contain" : "cover";
  if (fit === "contain") return buildStaticMediaFilter(ratio, mediaSetting);
  const speed = clampNumber(mediaSetting?.speed, 0, 100, 50) / 100;
  const fps = videoRenderFps();
  const frames = Math.max(1, Math.round(duration * fps));
  const totalZoom = 0.06 + speed * 0.2;
  const panZoom = 1.08 + speed * 0.18;
  const posX = clampNumber(mediaSetting?.positionX, 0, 100, 50) / 100;
  const posY = clampNumber(mediaSetting?.positionY, 0, 100, 50) / 100;
  const zoomByMotion = {
    still: "1.04",
    left: panZoom.toFixed(4),
    right: panZoom.toFixed(4),
    zoomIn: `1+${totalZoom.toFixed(4)}*on/${frames}`,
    zoomOut: `${(1 + totalZoom).toFixed(4)}-${totalZoom.toFixed(4)}*on/${frames}`
  };
  const xByMotion = {
    still: `(iw-iw/zoom)*${posX.toFixed(4)}`,
    left: `(iw-iw/zoom)*on/${frames}`,
    right: `(iw-iw/zoom)*(1-on/${frames})`,
    zoomIn: `(iw-iw/zoom)*${posX.toFixed(4)}`,
    zoomOut: `(iw-iw/zoom)*${posX.toFixed(4)}`
  };
  return [
    `scale=${Math.round(ratio.width * 1.35)}:${Math.round(ratio.height * 1.35)}:force_original_aspect_ratio=increase`,
    `zoompan=z='${zoomByMotion[motion]}':x='${xByMotion[motion]}':y='(ih-ih/zoom)*${posY.toFixed(4)}':d=${frames}:s=${ratio.width}x${ratio.height}:fps=${fps}`,
    "setsar=1",
    "format=yuv420p"
  ].join(",");
}

function buildStaticMediaFilter(ratio, mediaSetting) {
  const fit = mediaSetting?.fit === "contain" ? "contain" : "cover";
  const posX = clampNumber(mediaSetting?.positionX, 0, 100, 50) / 100;
  const posY = clampNumber(mediaSetting?.positionY, 0, 100, 50) / 100;
  const fps = videoRenderFps();
  if (fit === "contain") {
    return [
      `scale=${ratio.width}:${ratio.height}:force_original_aspect_ratio=decrease`,
      `pad=${ratio.width}:${ratio.height}:(ow-iw)*${posX.toFixed(4)}:(oh-ih)*${posY.toFixed(4)}:color=0x151817`,
      `fps=${fps}`,
      "setsar=1",
      "format=yuv420p"
    ].join(",");
  }
  return [
    `scale=${ratio.width}:${ratio.height}:force_original_aspect_ratio=increase`,
    `crop=${ratio.width}:${ratio.height}:(iw-${ratio.width})*${posX.toFixed(4)}:(ih-${ratio.height})*${posY.toFixed(4)}`,
    `fps=${fps}`,
    "setsar=1",
    "format=yuv420p"
  ].join(",");
}

function segmentDuration(media, mediaSetting, perSegment) {
  const ext = path.extname(media.path).toLowerCase();
  if (videoExtensions.has(ext)) {
    const start = clampNumber(mediaSetting?.trimStart, 0, 86400, 0);
    const end = Number(mediaSetting?.trimEnd);
    if (Number.isFinite(end) && end > start + 0.2) return Math.max(0.5, end - start);
  }
  return perSegment;
}

function normalizeMediaSettings(value, mediaFiles) {
  const list = Array.isArray(value) ? value : [];
  return mediaFiles.map((file, index) => {
    const ext = path.extname(file.path).toLowerCase();
    const raw = list[index] || {};
    return {
      motion: imageExtensions.has(ext) && imageMotions.has(raw.motion) ? raw.motion : "still",
      speed: clampNumber(raw.speed, 0, 100, 50),
      fit: raw.fit === "contain" ? "contain" : "cover",
      positionX: clampNumber(raw.positionX, 0, 100, 50),
      positionY: clampNumber(raw.positionY, 0, 100, 50),
      trimStart: clampNumber(raw.trimStart, 0, 86400, 0),
      trimEnd: raw.trimEnd === "" || raw.trimEnd === null || raw.trimEnd === undefined ? "" : clampNumber(raw.trimEnd, 0, 86400, 0),
      duration: clampNumber(raw.duration, 0.5, 120, 3)
    };
  });
}

function normalizeSubtitleSettings(value) {
  const raw = value && typeof value === "object" ? value : {};
  return {
    fontFamily: fontFamilies.has(raw.fontFamily) ? raw.fontFamily : "PingFang SC",
    fontSize: clampNumber(raw.fontSize, 16, 72, 32),
    color: /^#[0-9a-fA-F]{6}$/.test(raw.color || "") ? raw.color : "#ffffff",
    outline: clampNumber(raw.outline, 0, 6, 2),
    x: clampNumber(raw.x, 8, 92, 50),
    y: clampNumber(raw.y, 8, 92, 82),
    exportSubtitles: raw.exportSubtitles !== false
  };
}

function normalizeAudioSettings(value) {
  const raw = value && typeof value === "object" ? value : {};
  return {
    voiceVolume: clampNumber(raw.voiceVolume, 0, 200, 100),
    musicVolume: clampNumber(raw.musicVolume, 0, 100, 18),
    compressVoiceSilence: raw.compressVoiceSilence !== false
  };
}

function normalizeTimeline(value, mediaFiles, mediaSettings) {
  const provided = Array.isArray(value) ? value : [];
  if (provided.length) {
    return provided
      .map((clip, itemIndex) => {
        const mediaIndex = clampNumber(clip.index, 0, mediaFiles.length - 1, 0);
        const setting = normalizeTimelineClipSetting(clip.setting || mediaSettings?.[mediaIndex], mediaFiles[mediaIndex]);
        const duration = clampNumber(clip.duration ?? setting.duration, 0.5, 86400, setting.duration || 3);
        return {
          id: String(clip.id || `clip-${itemIndex}`),
          index: mediaIndex,
          start: clampNumber(clip.start, 0, 86400, 0),
          end: clampNumber(clip.end, 0, 86400, 0),
          duration,
          setting: { ...setting, duration }
        };
      })
      .filter((clip) => mediaFiles[clip.index]);
  }
  let cursor = 0;
  return mediaFiles.map((media, index) => {
    const setting = normalizeTimelineClipSetting(mediaSettings?.[index], media);
    const duration = segmentDuration(media, setting, 3);
    const clip = { id: `clip-${index}`, index, start: cursor, end: cursor + duration, duration, setting: { ...setting, duration } };
    cursor = clip.end;
    return clip;
  });
}

function normalizeTimelineClipSetting(value, media) {
  const raw = value && typeof value === "object" ? value : {};
  const ext = media?.path ? path.extname(media.path).toLowerCase() : "";
  return {
    motion: imageExtensions.has(ext) && imageMotions.has(raw.motion) ? raw.motion : "still",
    speed: clampNumber(raw.speed, 0, 100, 50),
    fit: raw.fit === "contain" ? "contain" : "cover",
    positionX: clampNumber(raw.positionX, 0, 100, 50),
    positionY: clampNumber(raw.positionY, 0, 100, 50),
    trimStart: clampNumber(raw.trimStart, 0, 86400, 0),
    trimEnd: raw.trimEnd === "" || raw.trimEnd === null || raw.trimEnd === undefined ? "" : clampNumber(raw.trimEnd, 0, 86400, 0),
    duration: clampNumber(raw.duration, 0.5, 86400, 3)
  };
}

function fitTimelineToDuration(timeline, duration) {
  const total = timeline.reduce((sum, clip) => sum + Math.max(0.5, Number(clip.duration) || 0), 0);
  if (!timeline.length || !total || duration <= total + 0.1) return timeline;
  const scale = duration / total;
  let cursor = 0;
  return timeline.map((clip, index) => {
    const clipDuration = index === timeline.length - 1
      ? Math.max(0.5, duration - cursor)
      : Math.max(0.5, (Number(clip.duration) || 1) * scale);
    const next = { ...clip, start: cursor, end: cursor + clipDuration, duration: clipDuration, setting: { ...(clip.setting || {}), duration: clipDuration } };
    cursor = next.end;
    return next;
  });
}

function normalizeSubtitleSegments(value) {
  const provided = Array.isArray(value) ? value : [];
  return provided
    .map((segment) => ({
      text: String(segment.text || "").trim(),
      start: clampNumber(segment.start, 0, 86400, 0),
      end: clampNumber(segment.end, 0, 86400, 0)
    }))
    .filter((segment) => segment.text && segment.end > segment.start);
}

function normalizeGeneratedIndexTtsAudio(value) {
  if (!value || typeof value !== "object") return null;
  if (value.mode !== "full") return null;
  const audioPath = publicVoiceUrlToPath(value.audioUrl);
  const subtitleSegments = normalizeSubtitleSegments(value.subtitleSegments || []);
  if (!audioPath || !fs.existsSync(audioPath) || !subtitleSegments.length) return null;
  const explicitBackend = String(value.alignmentBackend || value.diagnostics?.alignmentBackend || "").trim();
  const inferredBackend = /识别音频|校准字幕|强制对齐/u.test(`${value.method || ""} ${value.statusText || ""}`) ? "whisper-cpp" : "";
  const alignmentBackend = explicitBackend || inferredBackend || "fast-local";
  return {
    audioPath,
    duration: clampNumber(value.duration, 0, 86400, 0),
    subtitleSegments,
    alignmentBackend,
    matchRatio: clampNumber(value.matchRatio ?? value.diagnostics?.alignmentMatchRatio, 0, 1, 0)
  };
}

function publicVoiceUrlToPath(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const pathname = raw.startsWith("http")
    ? (() => {
        try {
          return new URL(raw).pathname;
        } catch {
          return "";
        }
      })()
    : raw.split("?")[0];
  const prefix = `${publicVoicePreviewsPath}/`;
  if (!pathname.startsWith(prefix)) return "";
  const relative = decodeURIComponent(pathname.slice(prefix.length));
  const resolved = path.resolve(voicePreviewDir, relative);
  if (!resolved.startsWith(path.resolve(voicePreviewDir) + path.sep)) return "";
  return resolved;
}

function subtitlesMatchDuration(segments, duration) {
  if (!Array.isArray(segments) || !segments.length || !duration) return false;
  const lastEnd = Math.max(...segments.map((segment) => Number(segment.end) || 0));
  return Math.abs(lastEnd - duration) <= Math.max(0.35, duration * 0.08);
}

function parseJsonField(value, fallback) {
  if (!value) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return fallback;
  }
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

function assColor(hex) {
  const value = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.slice(1) : "ffffff";
  const rr = value.slice(0, 2);
  const gg = value.slice(2, 4);
  const bb = value.slice(4, 6);
  return `&H00${bb}${gg}${rr}`;
}

function escapeAssText(text) {
  return text.replace(/[{}]/g, "").replace(/\n/g, "\\N");
}

function imageExtensionForContentType(contentType) {
  if (contentType.includes("png")) return ".png";
  if (contentType.includes("webp")) return ".webp";
  if (contentType.includes("bmp")) return ".bmp";
  return ".jpg";
}

function safeOutputName(value, extension = "") {
  const ext = extension.startsWith(".") ? extension : `.${extension}`;
  const base = String(value || "image")
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70) || "image";
  return `${base}${ext}`;
}

function subtitleLineLength(ratio, fontSize) {
  return subtitleSoftLimit(ratio, fontSize);
}

function subtitleSegmentLimit(ratio, fontSize) {
  return subtitleSoftLimit(ratio, fontSize);
}

function subtitleSoftLimit(ratio, fontSize) {
  const isWide = ratio.width > ratio.height;
  const isSquare = ratio.width === ratio.height;
  const base = isWide ? 19 : isSquare ? 13 : 10;
  return Math.max(5, Math.min(24, Math.floor(base * (32 / Math.max(16, fontSize)))));
}

function captionLength(text) {
  return Array.from(String(text || "").replace(/\s+/g, "")).length;
}

function rankImagesForQuery(images, query) {
  return [...images].sort((a, b) => imageScore(b, query) - imageScore(a, query));
}

function imageScore(image, query) {
  const haystack = `${image.title || ""} ${image.source || ""}`.toLowerCase();
  const terms = [query, ...domainTerms(query)].map((item) => item.toLowerCase()).filter(Boolean);
  let score = 0;
  for (const term of terms) {
    if (haystack.includes(term)) score += term.length >= 4 ? 4 : 2;
  }
  if (image.source === "Pixabay") score += 8;
  if (image.source === "Pexels") score += 8;
  if (image.source === "DuckDuckGo Images") score += 5;
  if (image.source === "Wikipedia") score += 3;
  if (image.source === "Wikimedia Commons") score += 2;
  if (isIrrelevantImageForQuery(image, query)) score -= 100;
  if (image.width && image.height) score += Math.min(2, Math.log10(Math.max(image.width, image.height)) - 2);
  return score;
}

function isIrrelevantImageForQuery(image, query) {
  const text = String(query || "");
  const title = `${image?.title || ""} ${image?.source || ""}`.toLowerCase();
  const allowHumanBody = /残疾|义肢|假肢|轮椅|康复|医疗|disabled|prosthetic|wheelchair|medical/i.test(text);
  const allowBirds = /鸟|鸟类|飞鸟|动物|自然观察|bird|robin|animal/i.test(text);
  const allowFood = /食物|餐|蛋糕|咖啡|茶|美食|food|cake|coffee/i.test(text);
  const allowPeople = /人像|人物|游客|学生|教授|老师|讲解|people|person|tourist|student|teacher|professor/i.test(text);
  if (!allowHumanBody && /残疾|义肢|假肢|轮椅|prosthetic|disabled|wheelchair|amputee/i.test(title)) return true;
  if (!allowBirds && /鸟|bird|robin|sparrow|eagle|parrot/i.test(title)) return true;
  if (!allowFood && /cake|coffee|food|restaurant|蛋糕|咖啡|餐厅|美食/i.test(title)) return true;
  if (/园林|庭院|景观|假山|苏州|山水|Chinese classical garden|garden/i.test(text) && /model|fashion|dress|portrait photography|photo shoot|美女|模特|写真|穿搭/i.test(title)) return true;
  if (!allowPeople && /园林|庭院|景观|假山|苏州|山水|Chinese classical garden|garden/i.test(text) && /portrait|person|people|woman|girl|umbrella|人像|肖像|雨伞/i.test(title)) return true;
  if (/logo|icon|svg|cartoon|meme|表情包|卡通|漫画|标志|图标/i.test(title)) return true;
  return false;
}

function extractDuckDuckGoToken(html) {
  const patterns = [
    /vqd=['"]([^'"]+)['"]/,
    /vqd=([^&"']+)/,
    /"vqd":"([^"]+)"/
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return match[1];
  }
  return "";
}

function domainTerms(text) {
  const dictionary = [
    "窗户借景", "漏窗框景", "窗景", "借景", "园林景观", "园林", "景观", "庭院", "绿化", "公园", "花园", "植物", "草坪",
    "养老服务", "养老院", "康养社区", "康养", "养老", "适老化", "护理院", "护理", "照护", "陪护", "老人", "老年", "长者", "银发",
    "机电设备", "机电工程", "机电", "电气", "机械", "设备", "电机", "电力", "工程",
    "太阳能", "清洁能源", "新能源", "光伏", "电能", "工厂", "家庭", "城市", "乡村",
    "建筑", "道路", "桥梁", "学校", "医院", "农业", "工业", "环保", "水利", "科技"
  ];
  return dictionary.filter((word) => String(text || "").includes(word));
}

function singleLineSubtitle(text, maxChars) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean || " ";
}

function normalizeUploadFile(file) {
  return {
    path: file.path,
    originalName: file.originalname,
    mimeType: file.mimetype,
    size: file.size
  };
}

function safeJob(job) {
  const { outputPath, ...safe } = job;
  return safe;
}

function safeIndexTtsJob(task) {
  if (!task) return null;
  const {
    promptPath,
    outputPath,
    workingDir,
    captions,
    generationText,
    cancelRequested,
    ...safe
  } = task;
  return safe;
}

function touchIndexTtsJob(task) {
  const elapsedSeconds = Math.max(0, Math.round((Date.now() - (task.startedAt || Date.now())) / 1000));
  return {
    ...task,
    elapsedSeconds: task.elapsedSeconds ?? elapsedSeconds,
    updatedAt: new Date().toISOString()
  };
}

function updateIndexTtsJob(id, patch) {
  const current = indexTtsJobs.get(id);
  if (!current) return null;
  const next = touchIndexTtsJob({ ...current, ...patch });
  indexTtsJobs.set(id, next);
  return next;
}

function getJob(id) {
  return jobs.get(id);
}

function setJob(job) {
  jobs.set(job.id, touch(job));
  saveJob(job);
}

function updateJob(id, patch) {
  const current = getJob(id);
  if (!current) return null;
  const next = touch({ ...current, ...patch });
  jobs.set(id, next);
  saveJob(next);
  return next;
}

function touch(job) {
  return { ...job, updatedAt: new Date().toISOString() };
}

function saveJob(job) {
  const dir = path.join(jobsDir, job.id);
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, "job.json"), JSON.stringify(job, null, 2));
}

function loadSavedJobs() {
  if (!fs.existsSync(jobsDir)) return;
  for (const entry of fs.readdirSync(jobsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(jobsDir, entry.name, "job.json");
    if (!fs.existsSync(file)) continue;
    try {
      const job = JSON.parse(fs.readFileSync(file, "utf8"));
      if (job.status === "running" || job.status === "queued") {
        job.status = "failed";
        job.error = "服务重启后任务已中断，请重新创建";
        job.message = "任务已中断";
      }
      jobs.set(job.id, job);
    } catch {
      // Ignore corrupted job metadata.
    }
  }
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function escapeConcatPath(filePath) {
  return filePath.replace(/'/g, "'\\''");
}

function escapeFilterPath(filePath) {
  return filePath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

async function parseSafeImageUrl(value) {
  const url = new URL(String(value || ""));
  if (url.protocol !== "https:") {
    throw new Error("当前只允许导入 HTTPS 图片");
  }
  await assertPublicHost(url.hostname);
  return url;
}

async function assertPublicHost(hostname) {
  const lower = hostname.toLowerCase();
  if (
    lower === "localhost" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower === "metadata.google.internal"
  ) {
    throw new Error("图片地址不安全，已跳过");
  }
  const records = await dns.lookup(lower, { all: true }).catch(() => []);
  if (!records.length) throw new Error("图片地址无法解析");
  if (records.some((record) => isPrivateAddress(record.address))) {
    throw new Error("图片地址不安全，已跳过");
  }
}

function isPrivateAddress(address) {
  if (net.isIP(address) === 4) {
    const parts = address.split(".").map((part) => Number(part));
    return (
      parts[0] === 10 ||
      parts[0] === 127 ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168) ||
      (parts[0] === 0)
    );
  }
  if (net.isIP(address) === 6) {
    const lower = address.toLowerCase();
    return lower === "::1" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80");
  }
  return true;
}

function isMiniMaxEnabled() {
  return process.env.MINIMAX_ENABLED === "true" && Boolean(process.env.MINIMAX_API_KEY);
}

function isIndexTtsEnabled() {
  return process.env.INDEXTTS_ENABLED === "true";
}

function indexTtsDeploymentMode() {
  const mode = String(process.env.INDEXTTS_MODE || "local").trim().toLowerCase();
  return mode === "server" || mode === "cloud" ? "server" : "local";
}

function indexTtsIsServerMode() {
  return indexTtsDeploymentMode() === "server";
}

function indexTtsCanExposeOriginalPage() {
  return !indexTtsIsServerMode();
}

function indexTtsProjectDir() {
  const fallback = indexTtsIsServerMode()
    ? "/opt/auto-video/index-tts"
    : "/Users/ccwhmacmini/Desktop/index-tts-macos/index-tts-macos";
  return path.resolve(String(process.env.INDEXTTS_PROJECT_DIR || fallback));
}

function firstExistingPath(paths) {
  return paths.find((item) => item && fs.existsSync(item)) || "";
}

function indexTtsPythonPath(projectDir = indexTtsProjectDir()) {
  const configured = String(process.env.INDEXTTS_PYTHON_BIN || process.env.INDEXTTS_PYTHON_PATH || "").trim();
  if (configured) return path.resolve(configured);
  return firstExistingPath([
    path.join(projectDir, ".venv", "bin", "python"),
    path.join(projectDir, "venv", "bin", "python"),
    path.join(projectDir, "env", "bin", "python")
  ]);
}

function indexTtsPythonReason(projectDir = indexTtsProjectDir()) {
  const configured = String(process.env.INDEXTTS_PYTHON_BIN || process.env.INDEXTTS_PYTHON_PATH || "").trim();
  if (configured) return `配置的 IndexTTS Python 不存在：${configured}`;
  return `IndexTTS Python 环境不存在，请设置 INDEXTTS_PYTHON_BIN，或在项目中准备 ${path.relative(projectDir, path.join(projectDir, ".venv", "bin", "python"))}`;
}

function indexTtsPort() {
  return clampNumber(process.env.INDEXTTS_BRIDGE_PORT || process.env.INDEXTTS_PORT, 1, 65535, 7862);
}

function indexTtsBaseUrl() {
  return String(process.env.INDEXTTS_BRIDGE_API_BASE || process.env.INDEXTTS_API_BASE || `http://127.0.0.1:${indexTtsPort()}`).replace(/\/$/, "");
}

function indexTtsBackendPreference() {
  return String(process.env.INDEXTTS_BACKEND || "gradio-first").trim() || "gradio-first";
}

function indexTtsUsesGradioFirst() {
  return indexTtsBackendPreference() === "gradio-first" && indexTtsGradioEnabled();
}

function indexTtsBackendCandidates() {
  if (indexTtsUsesGradioFirst()) return ["gradio", "bridge"];
  if (indexTtsBackendPreference() === "gradio-only" && indexTtsGradioEnabled()) return ["gradio"];
  return ["bridge"];
}

function indexTtsGradioEnabled() {
  return process.env.INDEXTTS_GRADIO_ENABLED !== "false";
}

function indexTtsGradioBaseUrl() {
  return String(process.env.INDEXTTS_GRADIO_API_BASE || "http://127.0.0.1:7860").replace(/\/$/, "");
}

function indexTtsAutoStartEnabled() {
  return process.env.INDEXTTS_AUTO_START === "true" || indexTtsIsServerMode();
}

function indexTtsGradioApiNames() {
  const configured = String(process.env.INDEXTTS_GRADIO_API_NAME || "").trim();
  if (configured) return [configured.startsWith("/") ? configured : `/${configured}`];
  return ["/gen_single", "/predict"];
}

function indexTtsRequiredFiles(projectDir = indexTtsProjectDir()) {
  return [
    "indextts/infer_v2.py",
    "checkpoints/bpe.model",
    "checkpoints/gpt.pth",
    "checkpoints/config.yaml",
    "checkpoints/s2mel.pth",
    "checkpoints/wav2vec2bert_stats.pt"
  ].map((item) => path.join(projectDir, item));
}

function indexTtsHfHome(projectDir = indexTtsProjectDir()) {
  return path.resolve(String(process.env.INDEXTTS_HF_HOME || process.env.HF_HOME || path.join(projectDir, ".huggingface")));
}

function indexTtsHubCacheDir(projectDir = indexTtsProjectDir()) {
  return path.join(indexTtsHfHome(projectDir), "hub");
}

function indexTtsCacheRequirements(projectDir = indexTtsProjectDir()) {
  const hubDir = indexTtsHubCacheDir(projectDir);
  return [
    {
      id: "facebook/w2v-bert-2.0",
      label: "facebook/w2v-bert-2.0",
      dir: path.join(hubDir, "models--facebook--w2v-bert-2.0"),
      requiredFiles: ["config.json", "preprocessor_config.json", "model.safetensors"]
    },
    {
      id: "amphion/MaskGCT",
      label: "amphion/MaskGCT",
      dir: path.join(hubDir, "models--amphion--MaskGCT"),
      requiredFiles: ["semantic_codec/model.safetensors"]
    }
  ];
}

function hasHfSnapshotFiles(modelDir, requiredFiles) {
  const snapshotsDir = path.join(modelDir, "snapshots");
  if (!fs.existsSync(snapshotsDir)) return false;
  for (const entry of fs.readdirSync(snapshotsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const snapshotDir = path.join(snapshotsDir, entry.name);
    if (requiredFiles.every((file) => fs.existsSync(path.join(snapshotDir, file)))) return true;
  }
  return false;
}

function indexTtsCacheStatus(projectDir = indexTtsProjectDir()) {
  const requirements = indexTtsCacheRequirements(projectDir).map((item) => ({
    id: item.id,
    label: item.label,
    ready: fs.existsSync(item.dir) && hasHfSnapshotFiles(item.dir, item.requiredFiles),
    path: item.dir
  }));
  return {
    hfHome: indexTtsHfHome(projectDir),
    hubDir: indexTtsHubCacheDir(projectDir),
    requirements,
    ready: requirements.every((item) => item.ready),
    missing: requirements.filter((item) => !item.ready).map((item) => item.label)
  };
}

function indexTtsProcessEnv(projectDir = indexTtsProjectDir()) {
  const { TRANSFORMERS_CACHE: _transformersCache, INDEXTTS_TRANSFORMERS_CACHE: _legacyIndexCache, ...baseEnv } = process.env;
  return {
    ...baseEnv,
    PYTHONUNBUFFERED: "1",
    HF_ENDPOINT: process.env.INDEXTTS_HF_ENDPOINT || process.env.HF_ENDPOINT || "https://hf-mirror.com",
    HF_HOME: indexTtsHfHome(projectDir),
    HF_HUB_CACHE: indexTtsHubCacheDir(projectDir),
    HF_HUB_DISABLE_XET: process.env.INDEXTTS_DISABLE_XET || process.env.HF_HUB_DISABLE_XET || "1"
  };
}

async function indexTtsProviderStatus(options = {}) {
  const projectDir = indexTtsProjectDir();
  const enabled = isIndexTtsEnabled();
  const missing = indexTtsRequiredFiles(projectDir).filter((item) => !fs.existsSync(item));
  const pythonPath = indexTtsPythonPath(projectDir);
  const pythonReady = Boolean(pythonPath && fs.existsSync(pythonPath));
  const cache = indexTtsCacheStatus(projectDir);
  const baseUrl = indexTtsBaseUrl();
  const portOpen = options.probe ? await isTcpPortOpen("127.0.0.1", indexTtsPort(), 800) : false;
  const mode = indexTtsDeploymentMode();
  const internalGradioBaseUrl = indexTtsGradioBaseUrl();
  const gradio = {
    enabled: indexTtsGradioEnabled(),
    preferred: indexTtsUsesGradioFirst(),
    baseUrl: indexTtsCanExposeOriginalPage() ? internalGradioBaseUrl : "",
    openable: indexTtsCanExposeOriginalPage(),
    portOpen: false,
    ready: false,
    reason: ""
  };
  if (options.probe && gradio.enabled) {
    try {
      const gradioUrl = new URL(internalGradioBaseUrl);
      const gradioHost = gradioUrl.hostname || "127.0.0.1";
      const gradioPort = Number(gradioUrl.port || (gradioUrl.protocol === "https:" ? 443 : 80));
      gradio.portOpen = await isTcpPortOpen(gradioHost, gradioPort, 800);
      gradio.ready = gradio.portOpen;
      if (!gradio.ready) gradio.reason = "IndexTTS Gradio API 未启动";
    } catch (error) {
      gradio.reason = `IndexTTS Gradio API 配置无效：${error.message}`;
    }
  }
  let serviceReady = false;
  let serviceLoading = false;
  let serviceReason = "";
  if (portOpen) {
    try {
      const health = await fetchJson(`${baseUrl}/health`, 1500);
      serviceReady = Boolean(health?.ready);
      serviceLoading = Boolean(health?.loading);
      if (!serviceReady) {
        serviceReason = health?.loading
          ? "IndexTTS 后台模型正在加载，请稍后"
          : health?.error
            ? `IndexTTS 后台加载失败：${String(health.error).split("\n").slice(-4).join(" ")}`
            : "IndexTTS 后台服务尚未准备好";
      }
    } catch (error) {
      serviceReason = `服务端口已开，但 IndexTTS Bridge 接口未响应：${error.message}`;
    }
  }
  let reason = "";
  const hasAnyService = serviceReady || (indexTtsUsesGradioFirst() && gradio.ready);
  const cacheRequired = !indexTtsUsesGradioFirst() || !gradio.ready;
  if (!enabled) reason = "未启用 INDEXTTS_ENABLED";
  else if (!fs.existsSync(projectDir)) reason = "IndexTTS 项目目录不存在";
  else if (missing.length) reason = `缺少模型或程序文件：${missing.map((item) => path.relative(projectDir, item)).join("、")}`;
  else if (!pythonReady) reason = indexTtsPythonReason(projectDir);
  else if (cacheRequired && !cache.ready) reason = `IndexTTS 辅助模型缓存缺失：${cache.missing.join("、")}。请先完成 IndexTTS 首次模型准备。`;
  else if (!hasAnyService) reason = indexTtsUsesGradioFirst()
    ? `${gradio.reason || "IndexTTS Gradio API 未启动"}；Bridge ${serviceReason || "服务尚未启动"}`
    : serviceReason || "IndexTTS Bridge 服务尚未启动";
  const exposeInternalDetails = !indexTtsIsServerMode();
  const clientCache = exposeInternalDetails
    ? cache
    : {
        ready: cache.ready,
        missing: cache.missing,
        requirements: cache.requirements.map((item) => ({
          id: item.id,
          label: item.label,
          ready: item.ready
        }))
      };
  return {
    enabled,
    mode,
    isServerMode: indexTtsIsServerMode(),
    canOpenOriginalPage: indexTtsCanExposeOriginalPage(),
    available: enabled && !missing.length && pythonReady && cache.ready && hasAnyService,
    setupReady: enabled && !missing.length && pythonReady && cache.ready,
    projectDir: exposeInternalDetails ? projectDir : "",
    backendPreference: indexTtsBackendPreference(),
    port: exposeInternalDetails ? indexTtsPort() : null,
    baseUrl: exposeInternalDetails ? baseUrl : "",
    activeBackend: indexTtsUsesGradioFirst() && gradio.ready ? "gradio" : serviceReady ? "bridge" : "",
    gradio,
    autoStart: indexTtsAutoStartEnabled(),
    pythonPath: exposeInternalDetails ? pythonPath : "",
    cache: clientCache,
    portOpen: exposeInternalDetails ? portOpen : false,
    serviceReady,
    serviceLoading,
    reason,
    logPath: exposeInternalDetails ? path.join(indexTtsLogDir, "indextts.log") : ""
  };
}

async function ensureIndexTtsService() {
  const initial = await indexTtsProviderStatus({ probe: true });
  if (!initial.enabled) throw new Error("IndexTTS 未启用，请在 .env 设置 INDEXTTS_ENABLED=true");
  if (initial.available) return initial;
  if (initial.reason && !/尚未启动|接口未响应|正在加载|尚未准备/.test(initial.reason)) throw new Error(initial.reason);
  if (initial.portOpen && initial.serviceLoading) {
    await waitForIndexTtsReady(Number(process.env.INDEXTTS_START_TIMEOUT_MS || 900000));
    const ready = await indexTtsProviderStatus({ probe: true });
    if (ready.available) return ready;
    throw new Error(`IndexTTS 后台加载后仍不可用：${ready.reason || "请查看日志"}`);
  }
  if (!indexTtsAutoStartEnabled()) throw new Error(`IndexTTS 未启动：${initial.reason || "请先启动本地服务"}`);
  if (!indexTtsStarting) indexTtsStarting = startIndexTtsService();
  try {
    await indexTtsStarting;
  } finally {
    indexTtsStarting = null;
  }
  const ready = await indexTtsProviderStatus({ probe: true });
  if (!ready.available) throw new Error(`IndexTTS 自动启动后仍不可用：${ready.reason || "请查看日志"}`);
  return ready;
}

async function startIndexTtsService() {
  const projectDir = indexTtsProjectDir();
  const pythonPath = indexTtsPythonPath(projectDir);
  if (!pythonPath || !fs.existsSync(pythonPath)) throw new Error(indexTtsPythonReason(projectDir));
  const logPath = path.join(indexTtsLogDir, "indextts.log");
  const logFd = fs.openSync(logPath, "a");
  fs.writeSync(logFd, `\n\n[${new Date().toISOString()}] Starting IndexTTS Bridge\n`);
  let exited = false;
  let exitCode = null;
  indexTtsProcess = spawn(pythonPath, [
    path.join(rootDir, "server", "indextts_bridge.py"),
    "--host",
    "127.0.0.1",
    "--port",
    String(indexTtsPort()),
    "--project-dir",
    projectDir,
    "--hf-home",
    indexTtsHfHome(projectDir),
    ...indexTtsAccelerationArgs()
  ], {
    cwd: projectDir,
    detached: false,
    stdio: ["ignore", logFd, logFd],
    env: indexTtsProcessEnv(projectDir)
  });
  indexTtsProcess.on("error", (error) => {
    try {
      fs.writeSync(logFd, `\n[IndexTTS 启动错误] ${error.message}\n`);
    } catch {
      // Ignore logging errors; the user-facing request will still fail clearly.
    }
  });
  indexTtsProcess.on("close", (code) => {
    exited = true;
    exitCode = code;
    try {
      fs.writeSync(logFd, `\n[IndexTTS 已退出] code=${code}\n`);
      fs.closeSync(logFd);
    } catch {
      // The fd may already be closed by the OS after process exit.
    }
    indexTtsProcess = null;
  });
  try {
    const timeoutMs = Number(process.env.INDEXTTS_START_TIMEOUT_MS || 900000);
    const started = await waitForIndexTtsReady(timeoutMs, () => exited);
    if (exited && !started) throw new Error(`IndexTTS 启动失败，退出码 ${exitCode}：${readLastLogLines(logPath, 18)}`);
    if (!started) throw new Error(`IndexTTS 仍在启动或下载模型，已等待 ${Math.round(timeoutMs / 1000)} 秒。请稍后再试，日志：${logPath}`);
  } catch (error) {
    if (!indexTtsProcess) {
      try {
        fs.closeSync(logFd);
      } catch {
        // Already closed.
      }
    }
    throw error;
  }
}

function indexTtsAccelerationArgs() {
  const args = [];
  if (process.env.INDEXTTS_FP16 === "true") args.push("--fp16");
  if (process.env.INDEXTTS_DEEPSPEED === "true") args.push("--deepspeed");
  if (process.env.INDEXTTS_CUDA_KERNEL === "true") args.push("--cuda-kernel");
  if (process.env.INDEXTTS_DEVICE) args.push("--device", process.env.INDEXTTS_DEVICE);
  return args;
}

async function waitForIndexTtsReady(timeoutMs, shouldStop = () => false) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (shouldStop()) return false;
    if (await isTcpPortOpen("127.0.0.1", indexTtsPort(), 1000)) {
      try {
        const health = await fetchJson(`${indexTtsBaseUrl()}/health`, 3000);
        if (health?.ready) return true;
        if (health?.error) return false;
      } catch {
        // The port can open before the bridge finishes binding handlers.
      }
    }
    await wait(1500);
  }
  return false;
}

function readLastLogLines(filePath, count) {
  try {
    const lines = fs.readFileSync(filePath, "utf8").trim().split(/\r?\n/);
    return lines.slice(-count).join("\n").slice(0, 2000);
  } catch {
    return `请查看日志：${filePath}`;
  }
}

async function fetchJson(url, timeoutMs) {
  const response = await fetchWithTimeout(url, {}, timeoutMs);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function isTcpPortOpen(host, portNumber, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port: portNumber });
    const finish = (value) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs);
    socket.on("connect", () => finish(true));
    socket.on("timeout", () => finish(false));
    socket.on("error", () => finish(false));
  });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function imageProviderStatus() {
  const pixabay = Boolean(process.env.PIXABAY_API_KEY);
  const pexels = Boolean(process.env.PEXELS_API_KEY);
  return {
    pixabay: {
      configured: pixabay,
      label: "Pixabay",
      note: pixabay ? "已配置，可自动找图" : "未配置 API Key"
    },
    pexels: {
      configured: pexels,
      label: "Pexels",
      note: pexels ? "已配置，可自动找图" : "未配置 API Key"
    },
    hasPrimaryProvider: pixabay || pexels
  };
}

function summarizeImageSources(images) {
  return (images || []).reduce((summary, image) => {
    const source = String(image?.source || image?.provider || "未知来源").trim() || "未知来源";
    summary[source] = (summary[source] || 0) + 1;
    return summary;
  }, {});
}

function alignmentProviderStatus() {
  const whisperCpp = whisperCppProviderStatus();
  return {
    backend: "whisper-cpp",
    available: whisperCpp.available,
    reason: whisperCpp.reason,
    ...whisperCpp,
    whisperCpp
  };
}

function whisperCppProviderStatus() {
  const bin = String(process.env.WHISPER_CPP_BIN || "").trim();
  const model = String(process.env.WHISPER_MODEL_PATH || "").trim();
  const language = String(process.env.WHISPER_LANGUAGE || "zh").trim() || "zh";
  if (!bin) {
    return { backend: "whisper-cpp", available: false, bin, model, language, reason: "未配置 WHISPER_CPP_BIN" };
  }
  if (!model) {
    return { backend: "whisper-cpp", available: false, bin, model, language, reason: "未配置 WHISPER_MODEL_PATH" };
  }
  if (!fs.existsSync(bin)) {
    return { backend: "whisper-cpp", available: false, bin, model, language, reason: "WHISPER_CPP_BIN 路径不存在" };
  }
  if (!fs.existsSync(model)) {
    return { backend: "whisper-cpp", available: false, bin, model, language, reason: "WHISPER_MODEL_PATH 模型文件不存在" };
  }
  return { backend: "whisper-cpp", available: true, bin, model, language, reason: "" };
}

function videoRenderFps() {
  return clampNumber(process.env.VIDEO_RENDER_FPS, 12, 30, 24);
}

function videoRenderCrf() {
  return clampNumber(process.env.VIDEO_RENDER_CRF, 18, 32, 26);
}

function videoRenderPreset() {
  const value = String(process.env.VIDEO_RENDER_PRESET || "ultrafast").trim();
  const allowed = new Set(["ultrafast", "superfast", "veryfast", "faster", "fast", "medium"]);
  return allowed.has(value) ? value : "ultrafast";
}

function miniMaxUrl(base, endpoint) {
  const url = new URL(endpoint, `${base.replace(/\/$/, "")}/`);
  if (process.env.MINIMAX_GROUP_ID) url.searchParams.set("GroupId", process.env.MINIMAX_GROUP_ID);
  return url;
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function uniqueList(values) {
  return [...new Set(values.filter(Boolean))];
}

function hasAudioPayload(filePath) {
  try {
    const stats = fs.statSync(filePath);
    return stats.size > 4096;
  } catch {
    return false;
  }
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.split("\n").slice(-8).join("\n").trim() || `${command} 运行失败`));
    });
  });
}

function capture(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr || `${command} 运行失败`));
    });
  });
}

function captureCombined(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(output);
      else reject(new Error(output.split("\n").slice(-8).join("\n").trim() || `${command} 运行失败`));
    });
  });
}

function runJsonProcess(command, args, input, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd || rootDir,
      env: options.env || process.env,
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const done = (error, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const timeoutMs = Number(options.timeoutMs || 0);
    const timer = timeoutMs > 0 ? setTimeout(() => {
      try {
        child.kill("SIGTERM");
      } catch {
        // The process may already be gone.
      }
      done(new Error(options.timeoutMessage || "后台任务运行超时"));
    }, timeoutMs) : null;
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => done(error));
    child.on("close", (code) => {
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
      const jsonLine = [...lines].reverse().find((line) => line.trim().startsWith("{"));
      let payload = null;
      if (jsonLine) {
        try {
          payload = JSON.parse(jsonLine);
        } catch {
          payload = null;
        }
      }
      if (code === 0 && payload) return done(null, payload);
      const message = payload?.error || stderr.split("\n").slice(-8).join("\n").trim() || stdout.split("\n").slice(-8).join("\n").trim();
      done(new Error(message || `${command} 运行失败`));
    });
    child.stdin.end(JSON.stringify(input || {}));
  });
}
