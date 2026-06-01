import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  CheckSquare,
  Clapperboard,
  Download,
  ExternalLink,
  FileText,
  ImagePlus,
  Link,
  Loader2,
  Music,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Video,
  Wand2
} from "lucide-react";
import "./styles.css";

const aspectOptions = [
  { id: "9:16", label: "9:16", hint: "竖屏" },
  { id: "16:9", label: "16:9", hint: "横屏" },
  { id: "1:1", label: "1:1", hint: "方形" }
];

const aspectSizes = {
  "9:16": { width: 1080, height: 1920 },
  "16:9": { width: 1920, height: 1080 },
  "1:1": { width: 1080, height: 1080 }
};

const statusLabels = {
  queued: "排队中",
  running: "生成中",
  completed: "已完成",
  failed: "失败"
};

const motionOptions = [
  { id: "still", label: "保持不动" },
  { id: "left", label: "向左移动" },
  { id: "right", label: "向右移动" },
  { id: "zoomIn", label: "推近" },
  { id: "zoomOut", label: "拉远" }
];

const fontOptions = [
  { value: "Source Han Sans SC", label: "思源黑体" },
  { value: "Noto Sans CJK SC", label: "Noto 黑体" },
  { value: "Source Han Serif SC", label: "思源宋体" },
  { value: "Noto Serif CJK SC", label: "Noto 宋体" },
  { value: "PingFang SC", label: "苹方" },
  { value: "Heiti SC", label: "黑体" },
  { value: "Songti SC", label: "宋体" },
  { value: "Kaiti SC", label: "楷体" },
  { value: "STFangsong", label: "仿宋" },
  { value: "Microsoft YaHei", label: "微软雅黑" },
  { value: "SimHei", label: "简体黑体" },
  { value: "SimSun", label: "简体宋体" },
  { value: "Arial", label: "Arial" },
  { value: "Helvetica", label: "Helvetica" }
];
const fitOptions = [
  { id: "cover", label: "填满画面" },
  { id: "contain", label: "完整显示" }
];

const defaultMediaSetting = { motion: "still", speed: 50, trimStart: 0, trimEnd: "", duration: 3, fit: "cover", positionX: 50, positionY: 50 };
const defaultSubtitleSettings = { fontFamily: "PingFang SC", fontSize: 32, color: "#ffffff", outline: 2, x: 50, y: 82, exportSubtitles: true };
const defaultAudioSettings = { voiceVolume: 100, musicVolume: 18, compressVoiceSilence: true };
const audioAccept = "audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.webm,.mp4,.mov,.aiff,.aif,.caf";
const voiceExportFormats = [
  { id: "mp3", label: "MP3" },
  { id: "wav", label: "WAV" },
  { id: "m4a", label: "M4A" },
  { id: "flac", label: "FLAC" },
  { id: "ogg", label: "OGG" }
];
const timelineZoomRange = { min: 6, max: 120, step: 4, default: 18 };

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    console.error("页面运行错误", error);
  }

  render() {
    if (this.state.error) {
      return (
        <main className="editor-shell">
          <div className="fatal-panel">
            <h1>页面刚才出错了，但没有跳走</h1>
            <p>{this.state.error?.message || "未知错误"}</p>
            <button type="button" onClick={() => window.location.reload()}>重新载入工作台</button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

function App() {
  const [mediaFiles, setMediaFiles] = useState([]);
  const [mediaSettings, setMediaSettings] = useState([]);
  const [timelineClips, setTimelineClips] = useState([]);
  const [timelineZoom, setTimelineZoom] = useState(timelineZoomRange.default);
  const [mediaMeta, setMediaMeta] = useState([]);
  const [mediaPreviewUrls, setMediaPreviewUrls] = useState([]);
  const [selectedClip, setSelectedClip] = useState(0);
  const [selectedMediaIndexes, setSelectedMediaIndexes] = useState([]);
  const [musicFile, setMusicFile] = useState(null);
  const [musicPreviewUrl, setMusicPreviewUrl] = useState("");
  const [voiceAudioFile, setVoiceAudioFile] = useState(null);
  const [voiceAudioPreviewUrl, setVoiceAudioPreviewUrl] = useState("");
  const [voiceAudioDuration, setVoiceAudioDuration] = useState(0);
  const [systemVoicePreviewUrl, setSystemVoicePreviewUrl] = useState("");
  const [systemVoicePreviewKey, setSystemVoicePreviewKey] = useState("");
  const [systemVoiceAudioDuration, setSystemVoiceAudioDuration] = useState(0);
  const [isPreparingVoicePreview, setIsPreparingVoicePreview] = useState(false);
  const [voiceAlignment, setVoiceAlignment] = useState(null);
  const [indexTtsJob, setIndexTtsJob] = useState(null);
  const [indexTtsGeneratedFile, setIndexTtsGeneratedFile] = useState(null);
  const [isImportingIndexTtsResult, setIsImportingIndexTtsResult] = useState(false);
  const [voiceExportFormat, setVoiceExportFormat] = useState("mp3");
  const [isExportingVoice, setIsExportingVoice] = useState(false);
  const [isRefiningSubtitles, setIsRefiningSubtitles] = useState(false);
  const [subtitleCalibrationStartedAt, setSubtitleCalibrationStartedAt] = useState(0);
  const [alignmentStatus, setAlignmentStatus] = useState(null);
  const [indexTtsStatus, setIndexTtsStatus] = useState(null);
  const [scriptFile, setScriptFile] = useState(null);
  const [script, setScript] = useState("");
  const [subtitleSettings, setSubtitleSettings] = useState(defaultSubtitleSettings);
  const [audioSettings, setAudioSettings] = useState(defaultAudioSettings);
  const [aspectRatio, setAspectRatio] = useState("9:16");
  const [voices, setVoices] = useState([]);
  const [providers, setProviders] = useState([]);
  const [voiceProvider, setVoiceProvider] = useState("system");
  const [voiceId, setVoiceId] = useState("");
  const [job, setJob] = useState(null);
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isFindingImages, setIsFindingImages] = useState(false);
  const [imageSearchMode, setImageSearchMode] = useState("quick");
  const [imageScenes, setImageScenes] = useState([]);
  const [sceneUrlDrafts, setSceneUrlDrafts] = useState({});
  const [isGeneratingScenes, setIsGeneratingScenes] = useState(false);
  const [importingSceneId, setImportingSceneId] = useState("");
  const [autoPickingSceneId, setAutoPickingSceneId] = useState("");
  const [loadingCandidateSceneId, setLoadingCandidateSceneId] = useState("");
  const [isExtractingAllScenes, setIsExtractingAllScenes] = useState(false);
  const [isScreenshotExtracting, setIsScreenshotExtracting] = useState(false);
  const [screenshotPickingSceneId, setScreenshotPickingSceneId] = useState("");
  const [quickFindStatus, setQuickFindStatus] = useState("");
  const [imageSearchStartedAt, setImageSearchStartedAt] = useState(0);
  const [imageSearchElapsed, setImageSearchElapsed] = useState(0);
  const [imageThemeSummary, setImageThemeSummary] = useState("");
  const [imageThemeDetails, setImageThemeDetails] = useState(null);
  const [imageSearchDiagnostics, setImageSearchDiagnostics] = useState([]);
  const [imageProviderStatus, setImageProviderStatus] = useState(null);
  const [isAssetDrawerOpen, setIsAssetDrawerOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState("");
  const [isPlaying, setIsPlaying] = useState(false);
  const [isDraggingSubtitle, setIsDraggingSubtitle] = useState(false);
  const [playhead, setPlayhead] = useState(0);
  const [activeTab, setActiveTab] = useState("clip");
  const mediaInputRef = useRef(null);
  const musicInputRef = useRef(null);
  const voiceAudioInputRef = useRef(null);
  const indexTtsGeneratedInputRef = useRef(null);
  const scriptInputRef = useRef(null);
  const previewFrameRef = useRef(null);
  const previewVideoRef = useRef(null);
  const musicAudioRef = useRef(null);
  const voiceAudioRef = useRef(null);
  const systemVoiceAudioRef = useRef(null);
  const dragClipRef = useRef(null);
  const imageSearchAbortRef = useRef(null);
  const imageSearchCancelledRef = useRef(false);
  const toastTimerRef = useRef(null);

  const baseTimeline = useMemo(() => buildTimeline(mediaFiles, mediaSettings, timelineClips), [mediaFiles, mediaSettings, timelineClips]);
  const currentSystemVoiceKey = `${voiceId}\n${script.trim()}`;
  const currentVoiceAlignmentKey = `${voiceProvider}\n${voiceId}\n${script.trim()}\n${voiceAudioFile?.name || ""}\n${voiceAudioFile?.size || 0}\n${audioSettings.compressVoiceSilence !== false}`;
  const activeVoiceAlignment = voiceAlignment?.key === currentVoiceAlignmentKey ? voiceAlignment : null;
  const voiceAudioPlaybackUrl = voiceProvider === "external"
    ? activeVoiceAlignment?.audioUrl || voiceAudioPreviewUrl
    : voiceProvider === "indextts"
      ? activeVoiceAlignment?.audioUrl || ""
      : "";
  const voiceSyncDuration = voiceProvider === "external" || voiceProvider === "indextts"
    ? activeVoiceAlignment?.duration || (voiceProvider === "external" ? voiceAudioDuration : 0)
    : systemVoicePreviewKey === currentSystemVoiceKey
      ? activeVoiceAlignment?.duration || systemVoiceAudioDuration
      : 0;
  const timeline = useMemo(
    () => fitTimelineToDuration(baseTimeline, voiceSyncDuration),
    [baseTimeline, voiceSyncDuration]
  );
  const totalDuration = timeline.length ? timeline[timeline.length - 1].end : 0;
  const subtitlePreviewDuration = useMemo(() => estimateSubtitlePreviewDuration(script, aspectRatio, subtitleSettings.fontSize), [script, aspectRatio, subtitleSettings.fontSize]);
  const previewDuration = totalDuration || voiceSyncDuration || subtitlePreviewDuration;
  const subtitleDuration = voiceSyncDuration || previewDuration;
  const activeClip = getActiveClip(timeline, playhead) || timeline[selectedClip] || null;
  const estimatedSubtitleSegments = useMemo(
    () => buildSubtitleSegments(script, subtitleDuration, aspectRatio, subtitleSettings.fontSize),
    [script, subtitleDuration, aspectRatio, subtitleSettings.fontSize]
  );
  const subtitleSegments = activeVoiceAlignment?.subtitleSegments?.length ? activeVoiceAlignment.subtitleSegments : estimatedSubtitleSegments;
  const activeSubtitle = getActiveSubtitle(subtitleSegments, playhead);
  const selectedTimelineClip = timeline[selectedClip] || null;
  const selectedMediaIndex = selectedTimelineClip?.index ?? -1;
  const selectedFile = selectedMediaIndex >= 0 ? mediaFiles[selectedMediaIndex] : null;
  const selectedSetting = selectedTimelineClip?.setting || defaultMediaSetting;
  const selectedVoices = useMemo(() => voices.filter((voice) => voice.provider === voiceProvider && !voice.disabled), [voices, voiceProvider]);
  const selectedAspect = aspectOptions.find((item) => item.id === aspectRatio) || aspectOptions[0];
  const isQualityImageSearchRunning = isExtractingAllScenes || isScreenshotExtracting || Boolean(autoPickingSceneId || screenshotPickingSceneId || loadingCandidateSceneId || importingSceneId);
  const isAnyImageSearchRunning = isFindingImages || isQualityImageSearchRunning;

  useEffect(() => {
    fetchVoices();
    fetchImageProviderStatus();
    fetchAlignmentStatus();
    fetchIndexTtsStatus();
    const savedJobId = localStorage.getItem("lastJobId");
    if (savedJobId) refreshJob(savedJobId);
  }, []);

  useEffect(() => {
    if (!selectedVoices.length) {
      setVoiceId("");
      return;
    }
    if (!selectedVoices.some((voice) => voice.id === voiceId)) setVoiceId(selectedVoices[0].id);
  }, [selectedVoices, voiceId]);

  useEffect(() => {
    if (!job || job.status === "completed" || job.status === "failed") return undefined;
    const timer = window.setInterval(() => refreshJob(job.id), 1400);
    return () => window.clearInterval(timer);
  }, [job?.id, job?.status]);

  useEffect(() => {
    if (!indexTtsJob || !["queued", "running"].includes(indexTtsJob.status)) return undefined;
    if (String(indexTtsJob.id || "").startsWith("local-")) return undefined;
    const timer = window.setInterval(() => refreshIndexTtsJob(indexTtsJob.id, indexTtsJob.key), 1600);
    return () => window.clearInterval(timer);
  }, [indexTtsJob?.id, indexTtsJob?.status, indexTtsJob?.key]);

  useEffect(() => {
    if (!isAnyImageSearchRunning || !imageSearchStartedAt) return undefined;
    const timer = window.setInterval(() => {
      setImageSearchElapsed(Math.round((Date.now() - imageSearchStartedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isAnyImageSearchRunning, imageSearchStartedAt]);

  useEffect(() => {
    if (!isAnyImageSearchRunning && imageSearchStartedAt) finishImageSearchTimer(imageSearchStartedAt);
  }, [isAnyImageSearchRunning, imageSearchStartedAt]);

  useEffect(() => {
    if (!isPlaying || !previewDuration) return undefined;
    let frame;
    let last = performance.now();
    const tick = (now) => {
      const delta = (now - last) / 1000;
      last = now;
      setPlayhead((value) => {
        const next = value + delta;
        if (next >= previewDuration) {
          setIsPlaying(false);
          return previewDuration;
        }
        return next;
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [isPlaying, previewDuration]);

  useEffect(() => () => {
    if (systemVoicePreviewUrl?.startsWith("blob:")) URL.revokeObjectURL(systemVoicePreviewUrl);
  }, [systemVoicePreviewUrl]);

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  useEffect(() => {
    if (playhead > previewDuration) setPlayhead(previewDuration || 0);
  }, [playhead, previewDuration]);

  useEffect(() => {
    const video = previewVideoRef.current;
    if (!video || !activeClip || !mediaFiles[activeClip.index]?.type.startsWith("video")) return;
    const local = Math.max(0, playhead - activeClip.start);
    const target = Number(activeClip.setting?.trimStart || 0) + local;
    if (Math.abs(video.currentTime - target) > 0.18) video.currentTime = target;
    if (isPlaying) video.play().catch(() => {});
    else video.pause();
  }, [activeClip?.id, activeClip?.index, playhead, isPlaying, mediaFiles]);

  useEffect(() => {
    const audio = currentVoiceAudio();
    if (!audio) return;
    audio.volume = clamp(audioSettings.voiceVolume / 100, 0, 1);
    if (!isPlaying || Number(audioSettings.voiceVolume) <= 0) {
      audio.pause();
      return;
    }
    syncAudioToPlayhead(audio, playhead);
    if (audio.paused) audio.play().catch(() => {});
  }, [audioSettings.voiceVolume, isPlaying, playhead, voiceProvider, voiceAudioPlaybackUrl, systemVoicePreviewUrl]);

  async function fetchVoices() {
    try {
      const response = await fetch("/api/voices");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "配音列表读取失败");
      setProviders(data.providers || []);
      setVoices(data.voices || []);
      const firstAvailable = (data.voices || []).find((voice) => voice.provider === "system" && !voice.disabled);
      if (firstAvailable) {
        setVoiceProvider(firstAvailable.provider);
        setVoiceId(firstAvailable.id);
      }
    } catch (fetchError) {
      setError(fetchError.message);
    }
  }

  async function fetchImageProviderStatus() {
    try {
      const response = await fetch("/api/image-providers/status");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "图库源状态读取失败");
      setImageProviderStatus(data);
    } catch {
      setImageProviderStatus(null);
    }
  }

  async function fetchAlignmentStatus() {
    try {
      const response = await fetch("/api/alignment/status");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "字幕对齐状态读取失败");
      setAlignmentStatus(data);
    } catch {
      setAlignmentStatus(null);
    }
  }

  async function fetchIndexTtsStatus() {
    try {
      const response = await fetch("/api/indextts/status");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "IndexTTS 状态读取失败");
      setIndexTtsStatus(data);
    } catch {
      setIndexTtsStatus({ enabled: false, available: false, reason: "无法读取 IndexTTS 状态" });
    }
  }

  async function refreshJob(id) {
    try {
      const response = await fetch(`/api/jobs/${id}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "任务状态读取失败");
      setJob(data);
      localStorage.setItem("lastJobId", data.id);
    } catch (refreshError) {
      setError(refreshError.message);
    }
  }

  function addMediaFiles(files, metas = []) {
    const next = Array.from(files || []);
    const nextMetas = next.map((file, index) => normalizeMediaMeta(metas[index], file));
    const existingKeys = new Set(importedMediaKeys(mediaMeta));
    const filtered = [];
    next.forEach((file, index) => {
      const meta = nextMetas[index];
      const duplicateKeys = mediaDuplicateKeys(meta, file);
      if (duplicateKeys.some((key) => existingKeys.has(key))) return;
      duplicateKeys.forEach((key) => existingKeys.add(key));
      filtered.push({ file, meta });
    });
    if (!filtered.length) return;
    const startIndex = mediaFiles.length;
    setMediaFiles((current) => [...current, ...filtered.map((item) => item.file)].slice(0, 80));
    setMediaSettings((current) => [...current, ...filtered.map((item) => ({ ...defaultMediaSetting, duration: item.file.type.startsWith("video") ? 3 : 3 }))].slice(0, 80));
    setMediaMeta((current) => [...current, ...filtered.map((item) => item.meta)].slice(0, 80));
    setMediaPreviewUrls((current) => [...current, ...filtered.map((item) => URL.createObjectURL(item.file))].slice(0, 80));
    setTimelineClips((current) => [
      ...current,
      ...filtered.map((item, offset) => createTimelineClip(startIndex + offset, item.file))
    ].slice(0, 240));
  }

  function removeMediaFile(index) {
    if (mediaPreviewUrls[index]) URL.revokeObjectURL(mediaPreviewUrls[index]);
    setMediaFiles((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setMediaSettings((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setMediaMeta((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setMediaPreviewUrls((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setTimelineClips((current) => current
      .filter((clip) => clip.index !== index)
      .map((clip) => ({ ...clip, index: clip.index > index ? clip.index - 1 : clip.index }))
    );
    setSelectedMediaIndexes((current) => current.filter((item) => item !== index).map((item) => (item > index ? item - 1 : item)));
    setSelectedClip((value) => Math.max(0, Math.min(value, timelineClips.length - 2)));
    showToast("已从当前项目移除 1 张素材");
  }

  function removeMediaFiles(indexes) {
    const targets = [...new Set(indexes)].filter((index) => index >= 0 && index < mediaFiles.length);
    if (!targets.length) return;
    if (targets.length > 1 && !window.confirm(`将从当前项目移除 ${targets.length} 张素材，不删除电脑原始文件。确认继续吗？`)) return;
    const targetSet = new Set(targets);
    targets.forEach((index) => {
      if (mediaPreviewUrls[index]) URL.revokeObjectURL(mediaPreviewUrls[index]);
    });
    setMediaFiles((current) => current.filter((_, index) => !targetSet.has(index)));
    setMediaSettings((current) => current.filter((_, index) => !targetSet.has(index)));
    setMediaMeta((current) => current.filter((_, index) => !targetSet.has(index)));
    setMediaPreviewUrls((current) => current.filter((_, index) => !targetSet.has(index)));
    setTimelineClips((current) => current
      .filter((clip) => !targetSet.has(clip.index))
      .map((clip) => ({ ...clip, index: clip.index - targets.filter((target) => target < clip.index).length }))
    );
    setSelectedMediaIndexes([]);
    setSelectedClip((value) => Math.max(0, Math.min(value, timelineClips.length - targets.length - 1)));
    showToast(`已从当前项目移除 ${targets.length} 张素材`);
  }

  function moveMediaFile(index, target) {
    setMediaFiles((current) => moveItem(current, index, target));
    setMediaSettings((current) => moveItem(current, index, target));
    setMediaMeta((current) => moveItem(current, index, target));
    setMediaPreviewUrls((current) => moveItem(current, index, target));
    setTimelineClips((current) => current.map((clip) => ({ ...clip, index: remapMovedIndex(clip.index, index, target) })));
    setSelectedMediaIndexes((current) => current.map((item) => remapMovedIndex(item, index, target)));
  }

  function toggleMediaSelection(index) {
    setSelectedMediaIndexes((current) => current.includes(index) ? current.filter((item) => item !== index) : [...current, index]);
  }

  function clearMediaSelection() {
    setSelectedMediaIndexes([]);
  }

  function dropMediaFile(target) {
    const from = dragClipRef.current;
    dragClipRef.current = null;
    if (from === null || from === target) return;
    moveMediaFile(from, target);
  }

  function updateMediaSetting(index, patch) {
    updateTimelineClip(index, patch);
  }

  function resizeTimelineClip(index, nextDuration) {
    const clip = timelineClips[index] || timeline[index];
    const setting = clip?.setting || defaultMediaSetting;
    const duration = clamp(Number(nextDuration) || 3, 0.5, 120);
    const patch = { duration: Number(duration.toFixed(1)) };
    const file = mediaFiles[clip?.index];
    if (file?.type.startsWith("video") && setting.trimEnd !== "" && setting.trimEnd !== null && setting.trimEnd !== undefined) {
      patch.trimEnd = Number((Number(setting.trimStart || 0) + duration).toFixed(1));
    }
    updateTimelineClip(index, patch);
  }

  function updateTimelineClip(index, patch) {
    setTimelineClips((current) => current.map((clip, itemIndex) => itemIndex === index
      ? normalizeTimelineClip({ ...clip, setting: { ...(clip.setting || defaultMediaSetting), ...patch } }, mediaFiles[clip.index])
      : clip
    ));
  }

  function moveTimelineClip(from, target) {
    setTimelineClips((current) => moveItem(current, from, target));
    setSelectedClip(target);
  }

  function insertMediaIntoTimeline(mediaIndex, targetIndex = timelineClips.length) {
    const file = mediaFiles[mediaIndex];
    if (!file) return;
    setTimelineClips((current) => {
      const next = [...current];
      const insertAt = clamp(Math.round(Number(targetIndex) || 0), 0, next.length);
      next.splice(insertAt, 0, createTimelineClip(mediaIndex, file, mediaSettings[mediaIndex]));
      return next;
    });
    setSelectedClip(clamp(targetIndex, 0, Math.max(0, timelineClips.length)));
    showToast("已放入时间线");
  }

  function removeTimelineClip(index) {
    if (!timelineClips.length) return;
    setTimelineClips((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setSelectedClip((value) => Math.max(0, Math.min(value, timelineClips.length - 2)));
    showToast("已从时间线移除片段，素材库文件仍保留");
  }

  function selectClip(index) {
    setSelectedClip(index);
    setActiveTab("clip");
    setPlayhead(timeline[index]?.start || 0);
  }

  function beginImageSearchTimer() {
    setImageSearchStartedAt(Date.now());
    setImageSearchElapsed(0);
  }

  function finishImageSearchTimer(startedAt = imageSearchStartedAt) {
    if (startedAt) setImageSearchElapsed(Math.max(0, Math.round((Date.now() - startedAt) / 1000)));
    setImageSearchStartedAt(0);
  }

  function updateSubtitleSetting(patch) {
    setSubtitleSettings((current) => ({ ...current, ...patch }));
  }

  function updateAudioSetting(patch) {
    setAudioSettings((current) => ({ ...current, ...patch }));
  }

  function showToast(message) {
    setToastMessage(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(""), 1800);
  }

  function handleMusicFile(file) {
    if (musicPreviewUrl) URL.revokeObjectURL(musicPreviewUrl);
    setMusicFile(file || null);
    setMusicPreviewUrl(file ? URL.createObjectURL(file) : "");
  }

  function handleVoiceAudioFile(file) {
    if (voiceAudioPreviewUrl) URL.revokeObjectURL(voiceAudioPreviewUrl);
    setVoiceAudioFile(file || null);
    setVoiceAudioPreviewUrl(file ? URL.createObjectURL(file) : "");
    setVoiceAudioDuration(0);
    setVoiceAlignment(null);
    setIndexTtsJob(null);
    setIndexTtsGeneratedFile(null);
  }

  async function openIndexTtsOriginalPage() {
    setError("");
    const fallbackUrl = indexTtsStatus?.gradio?.baseUrl || "http://127.0.0.1:7860/";
    if (indexTtsStatus?.canOpenOriginalPage === false || indexTtsStatus?.isServerMode) {
      setError("当前是云端内置模式，普通用户不需要打开 IndexTTS 原版页面，配音会由网站后台生成");
      return;
    }
    try {
      const response = await fetch("/api/indextts/status");
      const freshStatus = await response.json();
      if (response.ok) setIndexTtsStatus(freshStatus);
      if (freshStatus?.canOpenOriginalPage === false || freshStatus?.isServerMode) {
        setError("当前是云端内置模式，普通用户不需要打开 IndexTTS 原版页面，配音会由网站后台生成");
        return;
      }
      const url = freshStatus?.gradio?.baseUrl || fallbackUrl;
      if (!freshStatus?.setupReady && !freshStatus?.gradio?.ready) {
        setError(freshStatus?.reason || "IndexTTS 原版页面还没有准备好，请先确认本机 IndexTTS 可以打开");
        return;
      }
      window.open(url, "_blank", "noopener,noreferrer");
      showToast("已打开 IndexTTS 原版页面，生成后回到这里导入音频");
    } catch {
      window.open(fallbackUrl, "_blank", "noopener,noreferrer");
      showToast("已尝试打开 IndexTTS 原版页面");
    }
  }

  async function handleIndexTtsGeneratedAudioFile(file) {
    if (!file) return;
    const cleanScript = script.trim();
    if (!cleanScript) {
      setError("请先填写文案，再导入原版 IndexTTS 生成音频");
      return;
    }
    setError("");
    setIsImportingIndexTtsResult(true);
    try {
      const formData = new FormData();
      formData.append("script", cleanScript);
      formData.append("aspectRatio", aspectRatio);
      formData.append("subtitleSettings", JSON.stringify(subtitleSettings));
      formData.append("voiceAudio", file);
      const response = await fetch("/api/indextts/import-result", { method: "POST", body: formData });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "导入原版 IndexTTS 生成音频失败");
      setIndexTtsGeneratedFile(file);
      setVoiceAlignment({ key: currentVoiceAlignmentKey, ...data });
      setVoiceAudioDuration(Number(data.duration || 0));
      setIndexTtsJob(null);
      showToast("已导入原版 IndexTTS 克隆配音");
    } catch (importError) {
      setError(importError.message || "导入原版 IndexTTS 生成音频失败");
    } finally {
      setIsImportingIndexTtsResult(false);
    }
  }

  function currentVoiceAudio() {
    return voiceProvider === "external" || voiceProvider === "indextts" ? voiceAudioRef.current : systemVoiceAudioRef.current;
  }

  async function ensureVoicePreviewAudio() {
    const cleanScript = script.trim();
    if (!cleanScript) throw new Error("请先填写文案，再试听或预览配音");
    if (activeVoiceAlignment?.audioUrl) {
      const audio = currentVoiceAudio();
      if (audio) {
        audio.src = activeVoiceAlignment.audioUrl;
        audio.load();
        await waitForAudioReady(audio);
        return audio;
      }
    }

    if (voiceProvider === "indextts") {
      const audio = voiceAudioRef.current;
      if (!voiceAudioFile) throw new Error("请先上传 IndexTTS 音色参考音频");
      if (!activeVoiceAlignment?.audioUrl) throw new Error("请先点击“生成完整配音”或可选“短试听”，完成后再试听生成出的克隆声音");
      if (!audio) throw new Error("配音播放器未准备好");
      audio.src = activeVoiceAlignment.audioUrl;
      audio.load();
      await waitForAudioReady(audio);
      return audio;
    }

    if (voiceProvider === "external") {
      const audio = voiceAudioRef.current;
      const providerLabel = "外部配音音频";
      if (!audio || !voiceAudioPreviewUrl) throw new Error(`请先上传${providerLabel}`);
      setIsPreparingVoicePreview(true);
      try {
        const formData = new FormData();
        formData.append("script", cleanScript);
        formData.append("voiceProvider", voiceProvider);
        formData.append("aspectRatio", aspectRatio);
        formData.append("subtitleSettings", JSON.stringify(subtitleSettings));
        formData.append("audioSettings", JSON.stringify(audioSettings));
        if (voiceAudioFile) formData.append("voiceAudio", voiceAudioFile);
        const response = await fetch("/api/voice-alignment", { method: "POST", body: formData });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `${providerLabel}字幕对齐失败`);
        setVoiceAlignment({ key: currentVoiceAlignmentKey, ...data });
        if (data.audioUrl) {
          audio.src = data.audioUrl;
          audio.load();
        }
        await waitForAudioReady(audio);
        setVoiceAudioDuration(Number(data.duration || audio.duration) || 0);
        return audio;
      } catch (error) {
        throw error;
      } finally {
        setIsPreparingVoicePreview(false);
      }
    }

    const previewKey = `${voiceId}\n${cleanScript}`;
    const audio = systemVoiceAudioRef.current;
    if (!voiceId) throw new Error("请先选择一个配音音色");

    setIsPreparingVoicePreview(true);
    try {
      const response = await fetch("/api/voice-alignment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          script: cleanScript,
          voiceProvider: "system",
          voiceId,
          aspectRatio,
          subtitleSettings,
          audioSettings
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "配音字幕对齐失败");
      const url = data.audioUrl;
      if (!url) throw new Error("配音对齐成功但没有返回试听音频");
      setVoiceAlignment({ key: currentVoiceAlignmentKey, ...data });
      setSystemVoicePreviewUrl(url);
      setSystemVoicePreviewKey(previewKey);
      if (audio) {
        audio.src = url;
        audio.load();
        await waitForAudioReady(audio);
        setSystemVoiceAudioDuration(Number(data.duration || audio.duration) || 0);
      }
      return audio;
    } finally {
      setIsPreparingVoicePreview(false);
    }
  }

  async function previewVoice() {
    if (Number(audioSettings.voiceVolume) <= 0) {
      setError("配音音量现在是 0%，请先把配音音量调高");
      return;
    }
    setError("");
    try {
      const audio = await ensureVoicePreviewAudio();
      if (!audio) throw new Error("配音试听准备失败");
      audio.pause();
      audio.volume = clamp(audioSettings.voiceVolume / 100, 0, 1);
      audio.currentTime = 0;
      await audio.play();
    } catch (previewError) {
      setError(previewError.message || "配音试听失败，请换一个音色或重新点击试听");
    }
  }

  async function exportVoiceAudio() {
    setError("");
    if (Number(audioSettings.voiceVolume) <= 0) return setError("配音音量现在是 0%，请先把配音音量调高再导出");
    if (voiceProvider === "indextts" && activeVoiceAlignment?.mode !== "full") {
      return setError("请先生成完整配音，短试听不是最终配音音频");
    }
    try {
      setIsExportingVoice(true);
      const audio = await ensureVoicePreviewAudio();
      const audioUrl = audio?.currentSrc || audio?.src || activeVoiceAlignment?.audioUrl || "";
      if (!audioUrl) throw new Error("当前没有可导出的配音音频，请先生成或导入配音");
      const response = await fetch("/api/voice-export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audioUrl,
          format: voiceExportFormat,
          voiceVolume: audioSettings.voiceVolume
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "导出配音音频失败");
      const link = document.createElement("a");
      link.href = data.downloadUrl || data.audioUrl;
      link.download = data.filename || `voiceover.${voiceExportFormat}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      showToast(`配音音频已导出为 ${voiceExportFormat.toUpperCase()}`);
    } catch (exportError) {
      setError(exportError.message || "导出配音音频失败");
    } finally {
      setIsExportingVoice(false);
    }
  }

  async function refineSubtitleTiming() {
    setError("");
    if (!activeVoiceAlignment?.audioUrl) return setError("请先生成或导入配音，再识别音频校准字幕");
    if (!script.trim()) return setError("请先填写文案，再识别音频校准字幕");
    try {
      setIsRefiningSubtitles(true);
      setSubtitleCalibrationStartedAt(Date.now());
      const response = await fetch("/api/subtitle-refine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audioUrl: activeVoiceAlignment.audioUrl,
          script,
          aspectRatio,
          subtitleSettings
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "识别音频校准字幕失败");
      setVoiceAlignment({
        ...activeVoiceAlignment,
        ...data,
        key: currentVoiceAlignmentKey,
        provider: activeVoiceAlignment.provider || voiceProvider,
        mode: activeVoiceAlignment.mode,
        audioUrl: activeVoiceAlignment.audioUrl,
        duration: data.duration || activeVoiceAlignment.duration,
        diagnostics: {
          ...(activeVoiceAlignment.diagnostics || {}),
          alignmentBackend: data.alignmentBackend,
          alignmentMatchRatio: data.matchRatio
        }
      });
      showToast(data.statusText || "识别音频校准完成");
    } catch (refineError) {
      setError(refineError.message || "识别音频校准字幕失败，已有配音仍可试听、导出和创建视频");
    } finally {
      setIsRefiningSubtitles(false);
      setSubtitleCalibrationStartedAt(0);
    }
  }

  async function startIndexTtsGeneration(mode, event) {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    const cleanScript = script.trim();
    if (!cleanScript) return setError("请先填写文案，再生成 IndexTTS 克隆配音");
    if (!voiceAudioFile) return setError("请先上传 IndexTTS 音色参考音频");
    const generationKey = currentVoiceAlignmentKey;
    const formData = new FormData();
    formData.append("script", cleanScript);
    formData.append("mode", mode);
    formData.append("aspectRatio", aspectRatio);
    formData.append("subtitleSettings", JSON.stringify(subtitleSettings));
    formData.append("voiceAudio", voiceAudioFile);
    setError("");
    setActiveTab("audio");
    setIndexTtsJob({
      id: `local-${Date.now()}`,
      key: generationKey,
      mode,
      status: "queued",
      progress: 1,
      total: 1,
      currentIndex: 0,
      generationMode: "single",
      message: mode === "sample" ? "正在创建短试听任务" : "正在创建完整配音任务",
      localStartedAt: Date.now()
    });
    try {
      const response = await fetch("/api/indextts/jobs", { method: "POST", body: formData });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "IndexTTS 任务创建失败");
      setVoiceAlignment(null);
      setIndexTtsJob({ ...data, key: generationKey, localStartedAt: Date.now() });
    } catch (jobError) {
      setError(jobError.message || "IndexTTS 任务创建失败");
      setIndexTtsJob(null);
    }
  }

  async function refreshIndexTtsJob(id, generationKey) {
    try {
      const response = await fetch(`/api/indextts/jobs/${id}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "IndexTTS 进度读取失败");
      const next = {
        ...data,
        key: generationKey,
        localStartedAt: indexTtsJob?.id === data.id ? indexTtsJob.localStartedAt : Date.now()
      };
      setIndexTtsJob(next);
      if (next.status === "completed" && next.audioUrl && generationKey === currentVoiceAlignmentKey) {
        const alignmentBackend = next.alignmentBackend || next.diagnostics?.alignmentBackend || "";
        setVoiceAlignment({
          key: generationKey,
          provider: "indextts",
          method: next.mode === "sample" ? "IndexTTS 短试听" : alignmentBackend === "whisper-cpp" ? "IndexTTS 完整克隆配音 + 识别音频校准" : "IndexTTS 完整克隆配音 + 快速字幕同步",
          statusText: next.mode === "sample" ? "IndexTTS 短试听已生成" : alignmentBackend === "whisper-cpp" ? "配音已生成；字幕已识别校准" : "配音已生成，可试听/导出；字幕已快速同步",
          mode: next.mode,
          duration: next.duration,
          subtitleSegments: next.subtitleSegments || [],
          audioUrl: next.audioUrl,
          alignmentBackend,
          matchRatio: next.matchRatio ?? next.diagnostics?.alignmentMatchRatio,
          diagnostics: next.diagnostics || {}
        });
        setVoiceAudioDuration(Number(next.duration || 0));
      }
      if (next.status === "failed") setError(next.error || "IndexTTS 生成失败");
    } catch (progressError) {
      setError(progressError.message || "IndexTTS 进度读取失败");
    }
  }

  async function cancelIndexTtsGeneration() {
    if (!indexTtsJob?.id) return;
    if (String(indexTtsJob.id || "").startsWith("local-")) {
      setIndexTtsJob(null);
      return;
    }
    try {
      const response = await fetch(`/api/indextts/jobs/${indexTtsJob.id}/cancel`, { method: "POST" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "取消失败");
      setIndexTtsJob({ ...data, key: indexTtsJob.key });
    } catch (cancelError) {
      setError(cancelError.message || "取消 IndexTTS 生成失败");
    }
  }

  function stopVoicePreview() {
    [voiceAudioRef.current, systemVoiceAudioRef.current].forEach((audio) => {
      if (!audio) return;
      audio.pause();
      audio.currentTime = 0;
    });
  }

  function previewMusic() {
    const audio = musicAudioRef.current;
    if (!audio || !musicPreviewUrl) return;
    audio.volume = clamp(audioSettings.musicVolume / 100, 0, 1);
    audio.currentTime = 0;
    audio.play().catch(() => setError("音乐试听失败，请检查音频文件"));
  }

  function stopMusicPreview() {
    const audio = musicAudioRef.current;
    if (!audio) return;
    audio.pause();
    audio.currentTime = 0;
  }

  function dragSubtitle(event) {
    const frame = previewFrameRef.current;
    if (!frame) return;
    event.preventDefault();
    setIsDraggingSubtitle(true);
    const move = (moveEvent) => {
      const rect = frame.getBoundingClientRect();
      const rawX = Math.round(((moveEvent.clientX - rect.left) / rect.width) * 100);
      const rawY = Math.round(((moveEvent.clientY - rect.top) / rect.height) * 100);
      updateSubtitleSetting({
        x: snapPercent(rawX, [50], 3),
        y: snapPercent(rawY, [50, 82], 3)
      });
    };
    const stop = () => {
      setIsDraggingSubtitle(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    move(event);
  }

  async function handleScriptFile(file) {
    setScriptFile(file || null);
    if (!file) return;
    setScript(await file.text());
  }

  function autoSegmentScript() {
    const segmented = naturalCaptionParts(script, aspectRatio, subtitleSettings.fontSize).join("\n");
    if (segmented) setScript(segmented);
  }

  async function togglePlay() {
    if (!previewDuration) return;
    if (isPlaying) {
      setIsPlaying(false);
      currentVoiceAudio()?.pause();
      return;
    }

    const startAt = playhead >= previewDuration ? 0 : playhead;
    if (playhead >= previewDuration) setPlayhead(0);
    try {
      const shouldPlayVoice = Number(audioSettings.voiceVolume) > 0 && (
        (voiceProvider === "external" && voiceAudioPreviewUrl) ||
        (voiceProvider === "indextts" && activeVoiceAlignment?.audioUrl) ||
        (voiceProvider !== "external" && voiceProvider !== "indextts" && script.trim())
      );
      if (shouldPlayVoice) {
        const audio = await ensureVoicePreviewAudio();
        if (audio) {
          const actualDuration = Number(audio.duration) || 0;
          if (actualDuration > 0) {
            if (voiceProvider === "external") setVoiceAudioDuration(actualDuration);
            else setSystemVoiceAudioDuration(actualDuration);
            await new Promise((resolve) => requestAnimationFrame(resolve));
          }
          audio.pause();
          audio.volume = clamp(audioSettings.voiceVolume / 100, 0, 1);
          syncAudioToPlayhead(audio, startAt);
          await audio.play();
        }
      }
      setIsPlaying(true);
    } catch (playError) {
      setError(playError.message || "配音预览失败，请检查音色或音频文件");
      setIsPlaying(true);
    }
  }

  async function createVideo() {
    setError("");
    if (!script.trim()) return setError("请填写文案或上传文案文件");
    if (voiceProvider === "external" && !voiceAudioFile) return setError("请上传外部配音音频");
    if (voiceProvider === "indextts" && activeVoiceAlignment?.mode !== "full") return setError("请先生成完整配音，或导入原版 IndexTTS 生成音频后再创建视频");
    if ((voiceProvider === "system" || voiceProvider === "minimax") && !voiceId) return setError("请选择一个配音音色");
    if (Number(audioSettings.voiceVolume) <= 0) return setError("配音音量现在是 0%，请先把配音音量调高");
    const mediaError = await validateMediaBeforeCreate(mediaFiles);
    if (mediaError) return setError(mediaError);
    if (!subtitleSegments.length) return setError("字幕为空，请先填写文案");

    const formData = new FormData();
    mediaFiles.forEach((file) => formData.append("media", file));
    if (musicFile) formData.append("music", musicFile);
    if (voiceAudioFile) formData.append("voiceAudio", voiceAudioFile);
    if (scriptFile) formData.append("scriptFile", scriptFile);
    formData.append("script", script);
    formData.append("voiceProvider", voiceProvider);
    formData.append("voiceId", voiceId);
    formData.append("aspectRatio", aspectRatio);
    formData.append("mediaSettings", JSON.stringify(mediaSettings));
    formData.append("mediaMeta", JSON.stringify(mediaMeta));
    formData.append("subtitleSettings", JSON.stringify(subtitleSettings));
    formData.append("audioSettings", JSON.stringify(audioSettings));
    formData.append("timeline", JSON.stringify(timeline));
    formData.append("subtitleSegments", JSON.stringify(subtitleSegments));
    if (voiceProvider === "indextts" && activeVoiceAlignment?.mode === "full") {
      formData.append("indexttsGenerated", JSON.stringify(activeVoiceAlignment));
    }

    try {
      setIsSubmitting(true);
      const response = await fetch("/api/jobs", { method: "POST", body: formData });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "任务创建失败");
      setJob(data);
      localStorage.setItem("lastJobId", data.id);
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  function startImageSearchTask() {
    imageSearchAbortRef.current?.abort();
    const controller = new AbortController();
    imageSearchAbortRef.current = controller;
    imageSearchCancelledRef.current = false;
    beginImageSearchTimer();
    return controller.signal;
  }

  function cancelImageSearch() {
    imageSearchCancelledRef.current = true;
    imageSearchAbortRef.current?.abort();
    setIsFindingImages(false);
    setIsExtractingAllScenes(false);
    setIsScreenshotExtracting(false);
    setAutoPickingSceneId("");
    setScreenshotPickingSceneId("");
    setLoadingCandidateSceneId("");
    setQuickFindStatus("");
    finishImageSearchTimer();
    if (isQualityImageSearchRunning) {
      setImageScenes((current) => current.map((scene) => {
        if (!/找图中|截图取图中|批量取图中|候选|URL 兜底中/.test(scene.status || "")) return scene;
        return { ...scene, status: "已取消", candidateError: "已取消找图" };
      }));
    }
    setError("已取消找图");
  }

  function throwIfImageSearchCancelled() {
    if (imageSearchCancelledRef.current) throw new Error("已取消找图");
  }

  function isCancelledSearchError(error) {
    return imageSearchCancelledRef.current || error?.name === "AbortError" || error?.message === "已取消找图";
  }

  async function autoFindImages() {
    if (!script.trim()) return setError("请先填写文案，再根据文案找图");
    if (!imageProviderStatus?.hasPrimaryProvider) {
      const message = "请先在 .env 配置 PIXABAY_API_KEY 或 PEXELS_API_KEY，再使用图库直找。当前不会空跑网页抓取。";
      setQuickFindStatus(message);
      return setError(message);
    }
    const signal = startImageSearchTask();
    const startedAt = Date.now();
    setImageSearchStartedAt(startedAt);
    try {
      setError("");
      setImageSearchMode("quick");
      setIsGeneratingScenes(false);
      setIsExtractingAllScenes(false);
      setIsScreenshotExtracting(false);
      setAutoPickingSceneId("");
      setScreenshotPickingSceneId("");
      setLoadingCandidateSceneId("");
      setImportingSceneId("");
      setImageSearchDiagnostics([]);
      setQuickFindStatus("正在分析文案场景，优先按当前字幕找图");
      setIsFindingImages(true);
      const seenUrls = new Set(importedMediaKeys(mediaMeta));
      const importedItems = [];
      const slots = Math.max(0, 80 - mediaFiles.length);
      if (!slots) throw new Error("素材库已满，最多 80 个素材");
      const scenes = await requestImageScenes(signal);
      if (!scenes.length) throw new Error("没有生成可找图的文案场景");
      const targetScenes = scenes.slice(0, Math.min(slots, 30));
      const theme = targetScenes.find((scene) => scene.theme)?.theme || {};
      const themePool = [];
      let themeFallbackCount = 0;
      const failedScenes = [];
      for (const [sceneIndex, scene] of targetScenes.entries()) {
        throwIfImageSearchCancelled();
        setQuickFindStatus(`正在按第 ${scene.index} 段文案找图 ${sceneIndex + 1}/${targetScenes.length}`);
        const imported = await importFirstImageForScene(scene, seenUrls, signal);
        if (imported) {
          importedItems.push(imported);
        } else {
          setQuickFindStatus(`场景 ${scene.index} 当前段没有合适图片，才使用全文主题兜底`);
          const fallback = await importThemeFallbackImage(scene, theme, themePool, seenUrls, signal);
          if (fallback) {
            themeFallbackCount += 1;
            importedItems.push(fallback);
          } else {
            failedScenes.push(scene.index);
          }
        }
      }
      if (!importedItems.length) throw new Error("Pixabay/Pexels 没有找到可预览且匹配的图片，请切到 Chrome/浏览器找图兜底，或换一段文案再试");
      addMediaFiles(importedItems.map((item) => item.file), importedItems.map((item) => mediaMetaFromCandidate(item.candidate, "URL 导入")));
      const sourceSummary = summarizeSources(importedItems.map((item) => item.candidate));
      const sourceText = formatSourceSummary(sourceSummary) || "图库";
      const supplementText = themeFallbackCount ? `；其中 ${themeFallbackCount} 张抽象/无结果场景使用全文主题补图` : "";
      const elapsedText = `用时 ${formatSeconds(Math.round((Date.now() - startedAt) / 1000))}`;
      const resultMessage = failedScenes.length
        ? `已导入 ${importedItems.length}/${targetScenes.length} 张图片，来源：${sourceText}${supplementText}；图库非重复图片不足，场景 ${failedScenes.join("、")} 需要 Chrome/浏览器补图；${elapsedText}`
        : `已导入 ${importedItems.length}/${targetScenes.length} 张图片，来源：${sourceText}${supplementText}；${elapsedText}`;
      setQuickFindStatus(resultMessage);
      setError(resultMessage);
    } catch (searchError) {
      const message = isCancelledSearchError(searchError) ? "已取消找图" : searchError.message;
      setQuickFindStatus(message);
      setError(message);
    } finally {
      if (imageSearchAbortRef.current?.signal === signal) imageSearchAbortRef.current = null;
      setIsFindingImages(false);
      finishImageSearchTimer(startedAt);
    }
  }

  async function requestImageScenes(signal) {
    const response = await fetch("/api/image-scenes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ script, aspectRatio, fontSize: subtitleSettings.fontSize }),
      signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "找图任务生成失败");
    const theme = data.scenes?.find((scene) => scene.theme?.summary)?.theme;
    setImageThemeDetails(theme || null);
    setImageThemeSummary(theme?.summaryText || theme?.summary || "");
    return data.scenes || [];
  }

  async function importFirstImageForScene(scene, seenUrls, signal) {
    const queries = buildSceneCandidateQueries(scene, true).slice(0, 6);
    for (const query of queries) {
      throwIfImageSearchCancelled();
      const response = await fetch(`/api/image-search?q=${encodeURIComponent(query)}&limit=8&mode=quick&aspectRatio=${encodeURIComponent(aspectRatio)}`, { signal }).catch((error) => {
        if (error.name === "AbortError") throw new Error("已取消找图");
        return null;
      });
      if (!response) continue;
      const data = await response.json().catch(() => ({}));
      if (!response.ok) continue;
      if (Array.isArray(data.diagnostics)) setImageSearchDiagnostics(data.diagnostics);
      const ranked = rankImagesForQuery(data.images || [], query);
      for (const candidate of ranked) {
        if (isClearlyIrrelevantImage(candidate, scene, query)) continue;
        for (const url of candidateUrlOptions(candidate)) {
          throwIfImageSearchCancelled();
          if (!url || candidateDuplicateKeys({ ...candidate, usedUrl: url }).some((key) => seenUrls.has(key))) continue;
          try {
            const imported = await importRemoteImage(url, scene.searchQuery || candidate.title || "scene-image", signal);
            candidateDuplicateKeys({ ...candidate, usedUrl: url }).forEach((key) => seenUrls.add(key));
            return {
              ...imported,
              candidate: {
                ...candidate,
                query,
                usedUrl: url,
                matchReason: candidateMatchReason(candidate, scene, query)
              }
            };
          } catch {
            // Try the next candidate URL. Public image sources often block one form but allow another.
          }
        }
      }
    }
    return null;
  }

  async function fetchThemeImagePool(theme, desiredCount, seenUrls, signal) {
    const pool = [];
    const poolKeys = new Set();
    const themeScene = themeFallbackScene(theme);
    for (const query of buildThemePoolQueries(theme).slice(0, 8)) {
      throwIfImageSearchCancelled();
      if (pool.length >= desiredCount) break;
      const response = await fetch(`/api/image-search?q=${encodeURIComponent(query)}&limit=10&mode=quick&aspectRatio=${encodeURIComponent(aspectRatio)}`, { signal }).catch((error) => {
        if (error.name === "AbortError") throw new Error("已取消找图");
        return null;
      });
      if (!response) continue;
      const data = await response.json().catch(() => ({}));
      if (!response.ok) continue;
      if (Array.isArray(data.diagnostics)) setImageSearchDiagnostics(data.diagnostics);
      for (const candidate of rankImagesForQuery(data.images || [], query)) {
        if (isClearlyIrrelevantImage(candidate, themeScene, query)) continue;
        const keys = candidateDuplicateKeys(candidate);
        if (!keys.length || keys.some((key) => seenUrls.has(key) || poolKeys.has(key))) continue;
        keys.forEach((key) => poolKeys.add(key));
        pool.push({
          ...candidate,
          query,
          matchReason: `全文主题匹配：${theme?.summaryText || theme?.summary || query}`
        });
        if (pool.length >= desiredCount) break;
      }
    }
    return pool;
  }

  async function importThemeFallbackImage(scene, theme, themePool, seenUrls, signal) {
    let picked = await importFirstCandidateListForScene(scene, themePool, seenUrls, signal, "全文主题图补充");
    if (picked) return picked;
    const extraPool = await fetchThemeImagePool(theme, 12, seenUrls, signal);
    themePool.push(...extraPool);
    return importFirstCandidateListForScene(scene, themePool, seenUrls, signal, "全文主题图补充");
  }

  async function importFirstCandidateListForScene(scene, candidates, seenUrls, signal, fallbackReason = "") {
    while (candidates.length) {
      const candidate = candidates.shift();
      if (!candidate || isClearlyIrrelevantImage(candidate, scene, candidate.query || scene.searchQuery)) continue;
      for (const url of candidateUrlOptions(candidate)) {
        throwIfImageSearchCancelled();
        const withUrl = { ...candidate, usedUrl: url };
        if (!url || candidateDuplicateKeys(withUrl).some((key) => seenUrls.has(key))) continue;
        try {
          const imported = await importRemoteImage(url, scene.searchQuery || candidate.title || "scene-image", signal);
          candidateDuplicateKeys(withUrl).forEach((key) => seenUrls.add(key));
          return {
            ...imported,
            candidate: {
              ...withUrl,
              matchReason: fallbackReason
                ? `${fallbackReason}：${scene.theme?.summaryText || scene.theme?.summary || candidate.matchReason || "同主题画面"}`
                : candidateMatchReason(candidate, scene, candidate.query || scene.searchQuery)
            }
          };
        } catch {
          // Try the next URL/candidate.
        }
      }
    }
    return null;
  }

  async function generateImageScenes() {
    if (!script.trim()) return setError("请先填写文案，再生成高质量找图任务");
    const startedAt = Date.now();
    beginImageSearchTimer();
    try {
      setError("");
      setIsGeneratingScenes(true);
      const scenes = await requestImageScenes();
      setImageScenes(scenes.map((scene) => ({ ...scene, status: "待取图", importedPreviewUrl: "", candidates: [], candidateError: "" })));
      setSceneUrlDrafts({});
      setImageSearchMode("quality");
      setQuickFindStatus(`高质量找图任务已生成；用时 ${formatSeconds(Math.round((Date.now() - startedAt) / 1000))}`);
    } catch (sceneError) {
      setError(sceneError.message);
    } finally {
      setIsGeneratingScenes(false);
      finishImageSearchTimer(startedAt);
    }
  }

  function updateImageScene(id, patch) {
    setImageScenes((current) => current.map((scene) => scene.id === id ? { ...scene, ...patch } : scene));
  }

  function openImageSceneSearch(scene) {
    updateImageScene(scene.id, { status: "搜索中" });
    window.open(imageSearchUrl(scene.searchQuery), "_blank", "noopener,noreferrer");
  }

  async function copySceneQuery(scene) {
    await navigator.clipboard?.writeText(scene.searchQuery).catch(() => {});
    updateImageScene(scene.id, { status: "已复制搜索词" });
    showToast("搜索词已复制");
  }

  async function copyPinterestQuery(scene) {
    const query = scene.pinterestQuery || scene.searchQuery || "";
    await navigator.clipboard?.writeText(query).catch(() => {});
    updateImageScene(scene.id, { status: "已复制 Pinterest 词" });
    showToast("Pinterest 搜索词已复制");
  }

  function openPinterestScene(scene) {
    const query = scene.pinterestQuery || scene.searchQuery || "";
    updateImageScene(scene.id, { status: "Pinterest 参考中" });
    window.open(`https://www.pinterest.com/search/pins/?q=${encodeURIComponent(query)}`, "_blank", "noopener,noreferrer");
  }

  async function importSceneImage(scene) {
    const url = String(sceneUrlDrafts[scene.id] || "").trim();
    if (!url) return setError("请先粘贴 Chrome 中选中的图片地址");
    const signal = startImageSearchTask();
    try {
      setError("");
      setImportingSceneId(scene.id);
      updateImageScene(scene.id, { status: "导入中" });
      const imported = await importRemoteImage(url, scene.searchQuery, signal);
      addImportedSceneImage(scene, imported, { source: "URL 导入", usedUrl: url, query: scene.searchQuery, matchReason: "手动粘贴地址导入" });
      setSceneUrlDrafts((current) => ({ ...current, [scene.id]: "" }));
    } catch (importError) {
      const message = isCancelledSearchError(importError) ? "已取消找图" : importError.message;
      updateImageScene(scene.id, { status: isCancelledSearchError(importError) ? "已取消" : "导入失败" });
      setError(message);
    } finally {
      if (imageSearchAbortRef.current?.signal === signal) imageSearchAbortRef.current = null;
      setImportingSceneId("");
    }
  }

  async function loadSceneCandidates(scene) {
    const signal = startImageSearchTask();
    try {
      setError("");
      setLoadingCandidateSceneId(scene.id);
      updateImageScene(scene.id, { status: "正在找候选", candidateError: "" });
      const candidates = await fetchSceneCandidates(scene, { exhaustive: true, signal });
      if (!candidates.length) throw new Error("候选暂时不足，建议用 Chrome 精筛或稍后重试");
      updateImageScene(scene.id, { status: "已找到候选", candidates, candidateError: "" });
    } catch (candidateError) {
      const message = isCancelledSearchError(candidateError) ? "已取消找图" : candidateError.message;
      updateImageScene(scene.id, { status: isCancelledSearchError(candidateError) ? "已取消" : "候选失败", candidateError: message });
      setError(message);
    } finally {
      if (imageSearchAbortRef.current?.signal === signal) imageSearchAbortRef.current = null;
      setLoadingCandidateSceneId("");
    }
  }

  async function autoPickSceneImage(scene) {
    const slots = Math.max(0, 80 - mediaFiles.length);
    if (!slots) return setError("素材库已满，最多 80 个素材");
    const signal = startImageSearchTask();
    try {
      setError("");
      setAutoPickingSceneId(scene.id);
      updateImageScene(scene.id, { status: "自动取图中", candidateError: "" });
      const candidates = await sceneCandidatesForImport(scene, signal);
      const picked = await importFirstCandidateForScene(scene, candidates, signal);
      if (!picked) throw new Error("候选图地址被网站拦截或无法解码，已尝试原图、展示图、缩略图和上下文搜索");
    } catch (pickError) {
      const message = isCancelledSearchError(pickError) ? "已取消找图" : pickError.message;
      updateImageScene(scene.id, { status: isCancelledSearchError(pickError) ? "已取消" : "取图失败", candidateError: message });
      setError(message);
    } finally {
      if (imageSearchAbortRef.current?.signal === signal) imageSearchAbortRef.current = null;
      setAutoPickingSceneId("");
    }
  }

  async function extractAllSceneImages() {
    if (!imageScenes.length) return setError("请先生成找图任务");
    const emptyScenes = imageScenes.filter((scene) => !scene.importedPreviewUrl && scene.status !== "已跳过");
    if (!emptyScenes.length) return setError("当前场景都已经有图片了");
    const slots = Math.max(0, 80 - mediaFiles.length);
    if (!slots) return setError("素材库已满，最多 80 个素材");
    const signal = startImageSearchTask();
    try {
      setError("");
      setIsExtractingAllScenes(true);
      let successCount = 0;
      const failureNames = [];
      for (const scene of emptyScenes.slice(0, slots)) {
        throwIfImageSearchCancelled();
        setAutoPickingSceneId(scene.id);
        updateImageScene(scene.id, { status: "批量取图中", candidateError: "" });
        try {
          const candidates = await sceneCandidatesForImport(scene, signal);
          const picked = await importFirstCandidateForScene(scene, candidates, signal);
          if (!picked) throw new Error("候选图地址被网站拦截或无法解码，已尝试原图、展示图、缩略图和上下文搜索");
          successCount += 1;
        } catch (batchError) {
          failureNames.push(`场景 ${scene.index}`);
          updateImageScene(scene.id, { status: "等待人工精筛", candidateError: batchError.message });
        }
      }
      if (successCount) {
        setError(failureNames.length ? `已提取 ${successCount} 张图片，${failureNames.join("、")} 需要看候选图或 Chrome 精筛` : `已提取 ${successCount} 张图片`);
      } else {
        throw new Error("没有成功导入图片，请检查网络或使用 Chrome 精筛");
      }
    } catch (batchError) {
      setError(isCancelledSearchError(batchError) ? "已取消找图" : batchError.message);
    } finally {
      if (imageSearchAbortRef.current?.signal === signal) imageSearchAbortRef.current = null;
      setAutoPickingSceneId("");
      setIsExtractingAllScenes(false);
    }
  }

  async function captureAllSceneImages() {
    if (!imageScenes.length) return setError("请先生成找图任务");
    const emptyScenes = imageScenes.filter((scene) => !scene.importedPreviewUrl && scene.status !== "已跳过");
    if (!emptyScenes.length) return setError("当前场景都已经有图片了");
    const slots = Math.max(0, 80 - mediaFiles.length);
    if (!slots) return setError("素材库已满，最多 80 个素材");
    const signal = startImageSearchTask();
    try {
      setError("");
      setIsScreenshotExtracting(true);
      const targetScenes = emptyScenes.slice(0, slots);
      targetScenes.forEach((scene) => updateImageScene(scene.id, { status: "截图取图中", candidateError: "" }));
      const captures = await requestScreenshotCaptures(targetScenes, signal);
      let successCount = 0;
      const failedScenes = [];
      for (const scene of targetScenes) {
        throwIfImageSearchCancelled();
        const capture = captures.find((item) => item.sceneId === scene.id);
        if (capture?.ok) {
          await addScreenshotCapture(scene, capture);
          successCount += 1;
        } else {
          const fallbackOk = await fallbackImportScene(scene, capture?.error || "截图取图失败", signal);
          if (fallbackOk) successCount += 1;
          else failedScenes.push(`场景 ${scene.index}`);
        }
      }
      if (successCount) {
        setError(failedScenes.length ? `截图取图已导入 ${successCount} 张，${failedScenes.join("、")} 需要看候选图或 Chrome 精筛` : `截图取图已导入 ${successCount} 张图片`);
      } else {
        throw new Error("截图取图没有成功导入图片，请检查 Chrome 或网络后再试");
      }
    } catch (captureError) {
      setError(isCancelledSearchError(captureError) ? "已取消找图" : captureError.message);
    } finally {
      if (imageSearchAbortRef.current?.signal === signal) imageSearchAbortRef.current = null;
      setIsScreenshotExtracting(false);
    }
  }

  async function captureSingleSceneImage(scene) {
    const slots = Math.max(0, 80 - mediaFiles.length);
    if (!slots) return setError("素材库已满，最多 80 个素材");
    const signal = startImageSearchTask();
    try {
      setError("");
      setScreenshotPickingSceneId(scene.id);
      updateImageScene(scene.id, { status: "截图取图中", candidateError: "" });
      const captures = await requestScreenshotCaptures([scene], signal);
      const capture = captures.find((item) => item.sceneId === scene.id);
      if (capture?.ok) {
        await addScreenshotCapture(scene, capture);
        setError("截图取图已导入 1 张图片");
        return;
      }
      const fallbackOk = await fallbackImportScene(scene, capture?.error || "截图取图失败", signal);
      if (!fallbackOk) throw new Error(capture?.error || "截图取图没有成功导入图片");
    } catch (captureError) {
      const message = isCancelledSearchError(captureError) ? "已取消找图" : captureError.message;
      updateImageScene(scene.id, { status: isCancelledSearchError(captureError) ? "已取消" : "截图失败", candidateError: message });
      setError(message);
    } finally {
      if (imageSearchAbortRef.current?.signal === signal) imageSearchAbortRef.current = null;
      setScreenshotPickingSceneId("");
    }
  }

  async function requestScreenshotCaptures(scenes, signal) {
    const response = await fetch("/api/image-screenshot-capture", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scenes, aspectRatio }),
      signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "浏览器截图取图失败");
    return data.captures || [];
  }

  async function addScreenshotCapture(scene, capture) {
    const blob = base64ToBlob(capture.data, capture.mimeType || "image/jpeg");
    const valid = await canPreviewImage(blob);
    if (!valid) throw new Error("截图图片无法预览，已跳过");
    const file = new File([blob], capture.filename || `${safeFileName(scene.searchQuery || "screenshot-image")}.jpg`, { type: blob.type || "image/jpeg" });
    addImportedSceneImage(scene, {
      file,
      previewUrl: URL.createObjectURL(blob)
    }, {
      title: capture.title,
      source: "Chrome 截图",
      originalSource: capture.source,
      width: capture.width,
      height: capture.height,
      query: capture.query,
      usedUrl: capture.usedUrl,
      matchReason: capture.matchReason
    });
  }

  async function fallbackImportScene(scene, reason, signal) {
    throwIfImageSearchCancelled();
    updateImageScene(scene.id, { status: "截图失败，URL 兜底中", candidateError: reason });
    try {
      const candidates = await sceneCandidatesForImport(scene, signal);
      const picked = await importFirstCandidateForScene(scene, candidates, signal);
      if (!picked) updateImageScene(scene.id, { status: "等待人工精筛", candidateError: `${reason}；URL 兜底也未成功` });
      return picked;
    } catch (fallbackError) {
      updateImageScene(scene.id, { status: "等待人工精筛", candidateError: `${reason}；${fallbackError.message}` });
      return false;
    }
  }

  async function sceneCandidatesForImport(scene, signal) {
    throwIfImageSearchCancelled();
    const freshCandidates = await fetchSceneCandidates(scene, { exhaustive: true, signal });
    return mergeImageCandidates([...(scene.candidates || []), ...freshCandidates]);
  }

  async function importFirstCandidateForScene(scene, candidates, signal) {
    const seenUrls = new Set(importedMediaKeys(mediaMeta));
    let lastError = "";
    for (const candidate of candidates) {
      throwIfImageSearchCancelled();
      const urls = candidateUrlOptions(candidate);
      if (!urls.length) lastError = "候选图没有可导入地址";
      for (const url of urls) {
        throwIfImageSearchCancelled();
        if (!url || candidateDuplicateKeys({ ...candidate, usedUrl: url }).some((key) => seenUrls.has(key))) continue;
        candidateDuplicateKeys({ ...candidate, usedUrl: url }).forEach((key) => seenUrls.add(key));
        try {
          const imported = await importRemoteImage(url, scene.searchQuery || candidate.title || "scene-image", signal);
          addImportedSceneImage(scene, imported, { ...candidate, usedUrl: url });
          updateImageScene(scene.id, { candidates, candidateError: "" });
          return true;
        } catch (importError) {
          lastError = importError.message;
        }
      }
    }
    if (lastError) updateImageScene(scene.id, { candidateError: `最后一次导入失败：${lastError}` });
    return false;
  }

  async function importCandidateImage(scene, candidate) {
    const candidateKey = candidateStableKey(candidate);
    const signal = startImageSearchTask();
    try {
      setError("");
      setImportingSceneId(`${scene.id}:${candidateKey}`);
      updateImageScene(scene.id, { status: "导入中", candidateError: "" });
      let lastError = "";
      for (const url of candidateUrlOptions(candidate)) {
        throwIfImageSearchCancelled();
        if (candidateDuplicateKeys({ ...candidate, usedUrl: url }).some((key) => importedMediaKeys(mediaMeta).includes(key))) {
          throw new Error("这张图片已经在素材库里了，已拦截重复导入");
        }
        try {
      const imported = await importRemoteImage(url, scene.searchQuery || candidate.title || "scene-image", signal);
          addImportedSceneImage(scene, imported, { ...candidate, usedUrl: url });
          return;
        } catch (importError) {
          lastError = importError.message;
        }
      }
      throw new Error(lastError || "候选图没有可导入地址");
    } catch (candidateError) {
      const message = isCancelledSearchError(candidateError) ? "已取消找图" : candidateError.message;
      updateImageScene(scene.id, { status: isCancelledSearchError(candidateError) ? "已取消" : "导入失败", candidateError: message });
      setError(message);
    } finally {
      if (imageSearchAbortRef.current?.signal === signal) imageSearchAbortRef.current = null;
      setImportingSceneId("");
    }
  }

  function addImportedSceneImage(scene, imported, candidate = null) {
    if (candidateDuplicateKeys(candidate).some((key) => importedMediaKeys(mediaMeta).includes(key))) {
      updateImageScene(scene.id, { candidateError: "这张图片已经导入过，已跳过重复图" });
      return;
    }
    addMediaFiles([imported.file], [mediaMetaFromCandidate(candidate, "URL 导入")]);
    setSelectedClip(timelineClips.length);
    updateImageScene(scene.id, {
      status: "已选图",
      importedPreviewUrl: imported.previewUrl,
      selectedImage: candidate,
      candidateError: ""
    });
  }

  async function fetchSceneCandidates(scene, options = {}) {
    const queries = buildSceneCandidateQueries(scene, options.exhaustive);
    const seen = new Set();
    const candidates = [];
    for (const query of queries) {
      throwIfImageSearchCancelled();
      const response = await fetch(`/api/image-search?q=${encodeURIComponent(query)}&limit=8&mode=quality&aspectRatio=${encodeURIComponent(aspectRatio)}`, { signal: options.signal }).catch((error) => {
        if (error.name === "AbortError") throw new Error("已取消找图");
        return null;
      });
      if (!response) continue;
      const data = await response.json();
      if (!response.ok) continue;
      if (Array.isArray(data.diagnostics)) setImageSearchDiagnostics(data.diagnostics);
      const ranked = rankImagesForQuery(data.images || [], query);
      for (const image of ranked) {
        const keys = candidateDuplicateKeys(image);
        if (!keys.length || keys.some((key) => seen.has(key))) continue;
        if (keys.some((key) => importedMediaKeys(mediaMeta).includes(key)) || isClearlyIrrelevantImage(image, scene, query)) continue;
        keys.forEach((key) => seen.add(key));
        candidates.push({
          ...image,
          query,
          matchReason: candidateMatchReason(image, scene, query)
        });
        if (!options.exhaustive && candidates.length >= 8) return rankImagesForQuery(candidates, scene.searchQuery || query).slice(0, 6);
        if (options.exhaustive && candidates.length >= 18) return rankImagesForQuery(candidates, scene.searchQuery || query).slice(0, 12);
      }
    }
    return rankImagesForQuery(candidates, scene.searchQuery || queries[0] || "").slice(0, options.exhaustive ? 12 : 6);
  }

  function skipImageScene(scene) {
    updateImageScene(scene.id, { status: "已跳过" });
  }

  function removeCandidateImage(scene, candidate) {
    const key = candidateStableKey(candidate);
    updateImageScene(scene.id, {
      candidates: (scene.candidates || []).filter((item) => candidateStableKey(item) !== key),
      candidateError: ""
    });
    showToast("已删除候选图");
  }

  function clearSceneCandidates(scene) {
    updateImageScene(scene.id, { candidates: [], candidateError: "" });
    showToast(`已清空场景 ${scene.index} 的候选图`);
  }

  function clearAllCandidates() {
    const count = imageScenes.reduce((sum, scene) => sum + (scene.candidates?.length || 0), 0);
    setImageScenes((current) => current.map((scene) => ({ ...scene, candidates: [], candidateError: "" })));
    if (count) showToast(`已清空 ${count} 张候选图`);
  }

  async function importFirstUsableImage(images, query, seenUrls, signal) {
    const ranked = rankImagesForQuery(images, query);
    for (const item of ranked) {
      throwIfImageSearchCancelled();
      for (const url of candidateUrlOptions(item)) {
        throwIfImageSearchCancelled();
        if (!url || seenUrls.has(url)) continue;
        seenUrls.add(url);
        try {
          const imported = await importRemoteImage(url, query || item.title || "auto-image", signal);
          return imported.file;
        } catch {
          // Keep trying later URLs/candidates; search results often contain blocked or stale image URLs.
        }
      }
    }
    return null;
  }

  async function importRemoteImage(url, title, signal) {
    const response = await fetch("/api/image-imports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, title, filename: title }),
      signal
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "图片导入失败");
    }
    const blob = await response.blob();
    if (!blob.type.startsWith("image/")) throw new Error("导入结果不是图片");
    const valid = await canPreviewImage(blob);
    if (!valid) throw new Error("图片无法预览或解码，已跳过");
    const filename = decodeURIComponent(response.headers.get("X-Image-Filename") || "") || `${safeFileName(title || "auto-image")}${imageExtensionFromType(blob.type)}`;
    return {
      file: new File([blob], filename, { type: blob.type || "image/jpeg" }),
      previewUrl: URL.createObjectURL(blob),
      sourceUrl: url
    };
  }

  return (
    <main className="editor-shell">
      <header className="editor-topbar">
        <div className="brand"><Clapperboard size={24} /><span>全自动视频剪辑</span></div>
        <div className="topbar-actions">
          <button className="ghost-button" onClick={fetchVoices} type="button"><RefreshCw size={16} />刷新音色</button>
          <button className="primary-button" disabled={isSubmitting || job?.status === "running" || job?.status === "queued"} onClick={createVideo} type="button">
            {isSubmitting || job?.status === "running" || job?.status === "queued" ? <Loader2 className="spin" size={18} /> : <Wand2 size={18} />}
            创建视频
          </button>
        </div>
      </header>
      {toastMessage && <div className="toast-message">{toastMessage}</div>}

      <div className="editor-grid">
        <aside className="asset-panel panel">
          <div className="section-title"><ImagePlus size={18} /><h2>素材库</h2><span>{mediaFiles.length}/80</span></div>
          <button className="upload-zone compact" onClick={() => mediaInputRef.current?.click()} type="button"><Upload size={22} /><strong>批量上传</strong><span>图片 / 视频</span></button>
          <div className="asset-list-wrap">
            <div className="asset-subtitle"><strong>已导入素材</strong><button onClick={() => setIsAssetDrawerOpen(true)} type="button">大图查看</button><span>拖动可排序</span></div>
            {!!mediaFiles.length && (
              <div className="asset-bulk-bar">
                <span>已选 {selectedMediaIndexes.length}</span>
                <button disabled={!selectedMediaIndexes.length} onClick={() => removeMediaFiles(selectedMediaIndexes)} type="button">移除所选</button>
                <button disabled={!selectedMediaIndexes.length} onClick={clearMediaSelection} type="button">取消选择</button>
              </div>
            )}
            <div className="asset-list">
              {mediaFiles.map((file, index) => (
                <div
                  className={selectedMediaIndex === index ? "asset-item active" : "asset-item"}
                  draggable
                  key={mediaPreviewUrls[index] || `${file.name}-${file.size}-${index}`}
                  onClick={() => {
                    const existing = timeline.findIndex((clip) => clip.index === index);
                    if (existing >= 0) selectClip(existing);
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  onDragEnd={() => { dragClipRef.current = null; }}
                  onDragStart={(event) => {
                    dragClipRef.current = index;
                    event.dataTransfer.setData("application/x-media-index", String(index));
                  }}
                  onDrop={() => dropMediaFile(index)}
                  role="button"
                  tabIndex={0}
                  title="可拖动调整前后顺序"
                >
                  <button
                    className={selectedMediaIndexes.includes(index) ? "select-tick active" : "select-tick"}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleMediaSelection(index);
                    }}
                    title="选择素材"
                    type="button"
                  >
                    {selectedMediaIndexes.includes(index) ? <CheckSquare size={16} /> : <Square size={16} />}
                  </button>
                  <div className="asset-mini">
                    {file.type.startsWith("video") ? <video muted src={mediaPreviewUrls[index]} /> : <img alt="" src={mediaPreviewUrls[index]} />}
                  </div>
                  <div className="asset-info">
                    <span>{file.name}</span>
                    <small>{sourceLabel(mediaMeta[index])}</small>
                  </div>
                  <button
                    className="mini-remove-button"
                    onClick={(event) => {
                      event.stopPropagation();
                      removeMediaFile(index);
                    }}
                    title="从当前项目移除，不删除本地文件"
                    type="button"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
              {!mediaFiles.length && <div className="empty-asset-list">还没有素材</div>}
            </div>
          </div>
          <div className="image-search-tools">
            <div className="segmented compact">
              <button className={imageSearchMode === "quick" ? "active" : ""} onClick={() => setImageSearchMode("quick")} type="button"><Search size={15} />图库直找</button>
              <button className={imageSearchMode === "quality" ? "active" : ""} onClick={() => setImageSearchMode("quality")} type="button"><ExternalLink size={15} />Chrome/浏览器</button>
            </div>
            <div className="provider-status">
              <span className={imageProviderStatus?.pixabay?.configured ? "ok" : ""}>Pixabay {imageProviderStatus?.pixabay?.configured ? "已配置" : "未配置"}</span>
              <span className={imageProviderStatus?.pexels?.configured ? "ok" : ""}>Pexels {imageProviderStatus?.pexels?.configured ? "已配置" : "未配置"}</span>
            </div>
            <div className="image-search-elapsed">本次找图用时 {formatSeconds(imageSearchElapsed)}</div>
            {isAnyImageSearchRunning && (
              <button className="find-image-button cancel-search-button" onClick={cancelImageSearch} type="button">
                全部取消找图
              </button>
            )}
            {imageThemeSummary && (
              <div className="quick-find-status theme-summary">
                <strong>全文摘要</strong>
                <span>{imageThemeSummary}</span>
                {!!imageThemeDetails?.visualKeywords?.length && <em>搜索关键词：{imageThemeDetails.visualKeywords.slice(0, 8).join("、")}</em>}
              </div>
            )}
            {imageSearchMode === "quick" ? (
              <>
                <button className="find-image-button" disabled={isFindingImages} onClick={autoFindImages} type="button">
                  {isFindingImages ? <Loader2 className="spin" size={17} /> : <ImagePlus size={17} />}
                  {isFindingImages ? "正在图库下载" : "Pixabay/Pexels 自动找图"}
                </button>
                {quickFindStatus && <p className="quick-find-status">{quickFindStatus}</p>}
                {!!imageSearchDiagnostics.length && <SearchDiagnostics diagnostics={imageSearchDiagnostics} />}
              </>
            ) : (
              <div className="quality-search-panel">
                <button className="find-image-button" disabled={isGeneratingScenes} onClick={generateImageScenes} type="button">
                  {isGeneratingScenes ? <Loader2 className="spin" size={17} /> : <Search size={17} />}
                  {isGeneratingScenes ? "正在生成任务" : "生成找图任务"}
                </button>
                {!!imageScenes.length && (
                  <button className="find-image-button screenshot-button" disabled={isScreenshotExtracting || mediaFiles.length >= 80} onClick={captureAllSceneImages} type="button">
                    {isScreenshotExtracting ? <Loader2 className="spin" size={17} /> : <ImagePlus size={17} />}
                    {isScreenshotExtracting ? "Chrome截图中" : "Chrome截图取图"}
                  </button>
                )}
                {!!imageScenes.length && (
                  <button className="find-image-button extract-all-button" disabled={isExtractingAllScenes || mediaFiles.length >= 80} onClick={extractAllSceneImages} type="button">
                    {isExtractingAllScenes ? <Loader2 className="spin" size={17} /> : <ImagePlus size={17} />}
                    {isExtractingAllScenes ? "URL导入中" : "浏览器URL备用"}
                  </button>
                )}
                {!!imageScenes.some((scene) => scene.candidates?.length) && (
                  <div className="candidate-toolbar">
                    <button onClick={() => setIsAssetDrawerOpen(true)} type="button">候选大图</button>
                    <button onClick={clearAllCandidates} type="button">清空候选</button>
                  </div>
                )}
                <p className="hint-text">图库直找会直接从 Pixabay/Pexels 下载图片；这里保留 Chrome 截图和浏览器 URL 作为人工精筛兜底。</p>
                {!!imageSearchDiagnostics.length && <SearchDiagnostics diagnostics={imageSearchDiagnostics} />}
                {!!imageScenes.length && (
                  <div className="scene-list">
                    {imageScenes.map((scene) => (
                      <div className="scene-card" key={scene.id}>
                        <div className="scene-head"><strong>场景 {scene.index}</strong><span>{scene.status}</span></div>
                        <p>{scene.text}</p>
                        {scene.theme?.summary && <div className="scene-query theme-query">全文摘要：{scene.theme.summaryText || scene.theme.summary}</div>}
                        {scene.sceneUsesThemeFallback && <small>这段偏旁白/状态，已按全文主题找图。</small>}
                        <div className="scene-query">{scene.searchQuery}</div>
                        {scene.pinterestQuery && <div className="scene-query pinterest-query">Pinterest：{scene.pinterestQuery}</div>}
                        <small>{scene.matchReason || scene.visualHint}</small>
                        {scene.importedPreviewUrl && <img alt="" className="scene-preview" src={scene.importedPreviewUrl} />}
                        <div className="scene-primary-actions">
                          <button className="find-image-button" disabled={screenshotPickingSceneId === scene.id || mediaFiles.length >= 80} onClick={() => captureSingleSceneImage(scene)} type="button">
                            {screenshotPickingSceneId === scene.id ? <Loader2 className="spin" size={15} /> : <ImagePlus size={15} />}
                            {screenshotPickingSceneId === scene.id ? "截图中" : "Chrome截图"}
                          </button>
                          <button className="find-image-button" disabled={autoPickingSceneId === scene.id || mediaFiles.length >= 80} onClick={() => autoPickSceneImage(scene)} type="button">
                            {autoPickingSceneId === scene.id ? <Loader2 className="spin" size={15} /> : <ImagePlus size={15} />}
                            {autoPickingSceneId === scene.id ? "URL导入中" : "URL导入"}
                          </button>
                          <button className="find-image-button" disabled={loadingCandidateSceneId === scene.id} onClick={() => loadSceneCandidates(scene)} type="button">
                            {loadingCandidateSceneId === scene.id ? <Loader2 className="spin" size={15} /> : <Search size={15} />}
                            {loadingCandidateSceneId === scene.id ? "正在找" : "看候选图"}
                          </button>
                        </div>
                        {!!scene.candidateError && <div className="scene-warning">{scene.candidateError}</div>}
                        {!!scene.candidates?.length && (
                          <div className="scene-candidate-head">
                            <span>{scene.candidates.length} 张候选</span>
                            <button onClick={() => setIsAssetDrawerOpen(true)} type="button">大图查看</button>
                            <button onClick={() => clearSceneCandidates(scene)} type="button">清空本场景</button>
                          </div>
                        )}
                        {!!scene.candidates?.length && (
                          <div className="candidate-grid">
                            {scene.candidates.map((candidate) => {
                              const candidateKey = candidateStableKey(candidate);
                              return (
                              <div className="candidate-card" key={candidateKey}>
                                <img alt={candidate.title || scene.searchQuery} src={candidateDisplayUrl(candidate)} />
                                <div className="candidate-meta">
                                  <strong>{candidate.source || "图片源"}</strong>
                                  <span>{candidate.width && candidate.height ? `${candidate.width}x${candidate.height}` : "尺寸未知"}</span>
                                </div>
                                <p>{candidate.matchReason}</p>
                                <div className="candidate-actions">
                                  <button disabled={importingSceneId === `${scene.id}:${candidateKey}`} onClick={() => importCandidateImage(scene, candidate)} type="button">
                                    {importingSceneId === `${scene.id}:${candidateKey}` ? <Loader2 className="spin" size={14} /> : <Upload size={14} />}
                                    选这张
                                  </button>
                                  <button onClick={() => removeCandidateImage(scene, candidate)} type="button"><Trash2 size={14} />删除</button>
                                </div>
                              </div>
                              );
                            })}
                          </div>
                        )}
                        <div className="scene-actions">
                          <button onClick={() => openImageSceneSearch(scene)} type="button"><ExternalLink size={14} />搜索</button>
                          <button onClick={() => copySceneQuery(scene)} type="button"><Link size={14} />复制词</button>
                          <button onClick={() => openPinterestScene(scene)} type="button"><ExternalLink size={14} />Pinterest 灵感</button>
                          <button onClick={() => copyPinterestQuery(scene)} type="button"><Link size={14} />复制 Pinterest 词</button>
                          <button onClick={() => skipImageScene(scene)} type="button">跳过</button>
                        </div>
                        <details className="manual-import">
                          <summary>粘贴地址导入</summary>
                          <input
                            onChange={(event) => setSceneUrlDrafts((current) => ({ ...current, [scene.id]: event.target.value }))}
                            placeholder="粘贴 Chrome 里选中的图片地址"
                            type="url"
                            value={sceneUrlDrafts[scene.id] || ""}
                          />
                          <button className="find-image-button" disabled={importingSceneId === scene.id} onClick={() => importSceneImage(scene)} type="button">
                            {importingSceneId === scene.id ? <Loader2 className="spin" size={15} /> : <Upload size={15} />}
                            导入粘贴图
                          </button>
                          <small className="copyright-note">公开来源图片不等于可商用，发布前请确认授权。</small>
                        </details>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <input ref={mediaInputRef} accept="image/*,video/*" multiple onChange={(event) => { addMediaFiles(event.target.files); event.target.value = ""; }} type="file" hidden />
        </aside>

        <section className="stage-panel panel">
          <div className="stage-toolbar">
            <div className="aspect-group">
              {aspectOptions.map((option) => (
                <button className={aspectRatio === option.id ? "aspect-card active" : "aspect-card"} key={option.id} onClick={() => setAspectRatio(option.id)} type="button">
                  <strong>{option.label}</strong><span>{option.hint}</span>
                </button>
              ))}
            </div>
            <div className="time-readout">{formatTime(playhead)} / {formatTime(previewDuration)}</div>
          </div>

          {error && <div className="alert">{error}</div>}

          <PreviewStage
            activeClip={activeClip}
            activeSubtitle={activeSubtitle}
            aspectRatio={aspectRatio}
            isDraggingSubtitle={isDraggingSubtitle}
            isPlaying={isPlaying}
            mediaFiles={mediaFiles}
            mediaPreviewUrls={mediaPreviewUrls}
            previewDuration={previewDuration}
            onDragSubtitle={dragSubtitle}
            previewFrameRef={previewFrameRef}
            previewVideoRef={previewVideoRef}
            subtitleSettings={subtitleSettings}
            updateSubtitleSetting={updateSubtitleSetting}
          />

          <div className="transport">
            <button className="play-button" onClick={togglePlay} type="button">{isPlaying ? <Pause size={18} /> : <Play size={18} />}</button>
            <input max={Math.max(previewDuration, 0.1)} min="0" onChange={(event) => { setPlayhead(Number(event.target.value)); setIsPlaying(false); }} step="0.05" type="range" value={Math.min(playhead, previewDuration || 0)} />
          </div>

            <Timeline
              clips={timeline}
              files={mediaFiles}
              mediaMeta={mediaMeta}
              mediaPreviewUrls={mediaPreviewUrls}
            onInsertMedia={insertMediaIntoTimeline}
            onMove={moveTimelineClip}
            onResize={resizeTimelineClip}
            onSelect={selectClip}
            onTimelineZoom={setTimelineZoom}
            playhead={playhead}
            selectedClip={selectedClip}
            timelineZoom={timelineZoom}
            totalDuration={totalDuration}
          />

          <div className="job-card">
            <div className="job-status"><strong>{job ? statusLabels[job.status] || job.status : "未创建任务"}</strong><span>{job?.message || "预览确认后点击创建视频"}</span></div>
            <div className="progress-track"><div style={{ width: `${job?.progress || 0}%` }} /></div>
            {job?.error && <p className="error-text">{job.error}</p>}
            {job?.status === "completed" && <a className="download-button" href={job.downloadUrl}><Download size={18} />下载 MP4</a>}
            {job && <button className="clear-preview-button" onClick={() => { setJob(null); localStorage.removeItem("lastJobId"); }} type="button"><Trash2 size={17} />清空预览</button>}
          </div>
        </section>

        <aside className="inspector-panel panel">
          <div className="inspector-tabs">
            <button className={activeTab === "clip" ? "active" : ""} onClick={() => setActiveTab("clip")} type="button"><Scissors size={16} />片段</button>
            <button className={activeTab === "caption" ? "active" : ""} onClick={() => setActiveTab("caption")} type="button"><FileText size={16} />字幕</button>
            <button className={activeTab === "audio" ? "active" : ""} onClick={() => setActiveTab("audio")} type="button"><Music size={16} />声音</button>
          </div>

          {activeTab === "clip" && (
            <ClipInspector
              clip={timeline[selectedClip]}
              file={selectedFile}
              index={selectedClip}
              meta={mediaMeta[selectedMediaIndex]}
              mediaCount={timeline.length}
              setting={selectedSetting}
              onMove={moveTimelineClip}
              onRemove={removeTimelineClip}
              onUpdate={updateMediaSetting}
            />
          )}

          {activeTab === "caption" && (
            <CaptionInspector
              fontOptions={fontOptions}
              onAutoSegment={autoSegmentScript}
              onScriptFile={() => scriptInputRef.current?.click()}
              onUpdate={updateSubtitleSetting}
              script={script}
              setScript={setScript}
              settings={subtitleSettings}
              subtitleSegments={subtitleSegments}
            />
          )}

          {activeTab === "audio" && (
            <AudioInspector
              audioSettings={audioSettings}
              handleMusicFile={handleMusicFile}
              handleVoiceAudioFile={handleVoiceAudioFile}
              handleIndexTtsGeneratedAudioFile={handleIndexTtsGeneratedAudioFile}
              indexTtsStatus={indexTtsStatus}
              indexTtsJob={indexTtsJob}
              indexTtsGeneratedFile={indexTtsGeneratedFile}
              indexTtsGeneratedInputRef={indexTtsGeneratedInputRef}
              isImportingIndexTtsResult={isImportingIndexTtsResult}
              isExportingVoice={isExportingVoice}
              isRefiningSubtitles={isRefiningSubtitles}
              subtitleCalibrationStartedAt={subtitleCalibrationStartedAt}
              musicFile={musicFile}
              musicInputRef={musicInputRef}
              musicPreviewUrl={musicPreviewUrl}
              musicAudioRef={musicAudioRef}
              alignmentStatus={alignmentStatus}
              voiceAlignment={activeVoiceAlignment}
              isPreparingVoicePreview={isPreparingVoicePreview}
              onPreviewMusic={previewMusic}
              onPreviewVoice={previewVoice}
              onExportVoice={exportVoiceAudio}
              onRefineSubtitles={refineSubtitleTiming}
              onGenerateIndexTts={startIndexTtsGeneration}
              onOpenIndexTtsOriginal={openIndexTtsOriginalPage}
              onCancelIndexTts={cancelIndexTtsGeneration}
              onStopMusic={stopMusicPreview}
              onStopVoice={stopVoicePreview}
              onUpdateAudio={updateAudioSetting}
              providers={providers}
              selectedVoices={selectedVoices}
              setVoiceId={setVoiceId}
              setVoiceExportFormat={setVoiceExportFormat}
              setVoiceProvider={setVoiceProvider}
              voiceAudioFile={voiceAudioFile}
              voiceAudioInputRef={voiceAudioInputRef}
              voiceAudioPreviewUrl={voiceAudioPlaybackUrl}
              voiceAudioRef={voiceAudioRef}
              voiceExportFormat={voiceExportFormat}
              setVoiceAudioDuration={setVoiceAudioDuration}
              voiceId={voiceId}
              voiceProvider={voiceProvider}
            />
          )}
        </aside>
      </div>

      <input ref={scriptInputRef} accept=".txt,.md,text/plain,text/markdown" onChange={(event) => { handleScriptFile(event.target.files?.[0]); event.target.value = ""; }} type="file" hidden />
      <input ref={voiceAudioInputRef} accept={audioAccept} onChange={(event) => { handleVoiceAudioFile(event.target.files?.[0] || null); event.target.value = ""; }} type="file" hidden />
      <input ref={indexTtsGeneratedInputRef} accept={audioAccept} onChange={(event) => { handleIndexTtsGeneratedAudioFile(event.target.files?.[0] || null); event.target.value = ""; }} type="file" hidden />
      <input ref={musicInputRef} accept={audioAccept} onChange={(event) => { handleMusicFile(event.target.files?.[0] || null); event.target.value = ""; }} type="file" hidden />
      <audio onLoadedMetadata={(event) => setSystemVoiceAudioDuration(Number(event.currentTarget.duration) || 0)} ref={systemVoiceAudioRef} src={systemVoicePreviewUrl || undefined} />
      <audio onLoadedMetadata={(event) => setVoiceAudioDuration(Number(event.currentTarget.duration) || 0)} ref={voiceAudioRef} src={voiceAudioPlaybackUrl || undefined} />
      <audio ref={musicAudioRef} src={musicPreviewUrl || undefined} />
      {isAssetDrawerOpen && (
        <AssetDrawer
          imageScenes={imageScenes}
          importingSceneId={importingSceneId}
          mediaFiles={mediaFiles}
          mediaMeta={mediaMeta}
          mediaPreviewUrls={mediaPreviewUrls}
          onClearAllCandidates={clearAllCandidates}
          onClearSceneCandidates={clearSceneCandidates}
          onClose={() => setIsAssetDrawerOpen(false)}
          onImportCandidate={importCandidateImage}
          onRemoveCandidate={removeCandidateImage}
          onRemoveMedia={removeMediaFile}
          onRemoveSelectedMedia={() => removeMediaFiles(selectedMediaIndexes)}
          onSelectClip={(index) => {
            insertMediaIntoTimeline(index, timelineClips.length);
            setIsAssetDrawerOpen(false);
          }}
          onToggleMediaSelection={toggleMediaSelection}
          selectedMediaIndex={selectedMediaIndex}
          selectedMediaIndexes={selectedMediaIndexes}
        />
      )}
    </main>
  );
}

function PreviewStage({ activeClip, activeSubtitle, aspectRatio, isDraggingSubtitle, isPlaying, mediaFiles, mediaPreviewUrls, onDragSubtitle, previewDuration, previewFrameRef, previewVideoRef, subtitleSettings, updateSubtitleSetting }) {
  const file = activeClip ? mediaFiles[activeClip.index] : null;
  const setting = activeClip ? activeClip.setting || defaultMediaSetting : defaultMediaSetting;
  const url = activeClip ? mediaPreviewUrls[activeClip.index] : "";
  const isVideo = file?.type.startsWith("video");
  const mediaFitStyle = mediaObjectFitStyle(setting);
  const motionStyle = !isVideo && activeClip ? { ...mediaFitStyle, ...imageMotionStyle(setting, activeClip.progress) } : mediaFitStyle;
  const activeSubtitleText = activeSubtitle?.text || "";
  return (
    <div className="stage-wrap">
      <div className={`preview-stage ratio-${aspectRatio.replace(":", "-")}`} ref={previewFrameRef}>
        {file ? (
          isVideo ? (
            <video className="stage-media" muted playsInline ref={previewVideoRef} src={url} style={mediaFitStyle} />
          ) : (
            <img alt="" className="stage-media" src={url} style={motionStyle} />
          )
        ) : (
          <div className="empty-preview">
            {!activeSubtitleText && (
              <>
                <Play size={34} />
                <span>{previewDuration ? "未上传素材，正在预览字幕样式" : "填写文案后可直接预览字幕字体"}</span>
              </>
            )}
          </div>
        )}
        {isDraggingSubtitle && <div className="alignment-guides" aria-hidden="true"><span className="guide-x" /><span className="guide-y" /><span className="guide-safe" /></div>}
        {activeSubtitleText && (
          <div
            className="subtitle-preview"
            onPointerDown={onDragSubtitle}
            style={{
              color: subtitleSettings.color,
              fontFamily: previewFontFamily(subtitleSettings.fontFamily),
              fontSize: `${Math.max(11, subtitleSettings.fontSize * 0.62)}px`,
              left: `${subtitleSettings.x}%`,
              textShadow: `0 0 ${Math.max(1, subtitleSettings.outline)}px #000, 0 1px ${Math.max(1, subtitleSettings.outline)}px #000`,
              top: `${subtitleSettings.y}%`
            }}
          >
            {activeSubtitleText}
          </div>
        )}
        <div className="subtitle-stage-tools">
          <button onClick={() => updateSubtitleSetting({ fontSize: Math.max(16, subtitleSettings.fontSize - 2) })} type="button">A-</button>
          <span>{subtitleSettings.fontSize}</span>
          <button onClick={() => updateSubtitleSetting({ fontSize: Math.min(72, subtitleSettings.fontSize + 2) })} type="button">A+</button>
        </div>
        {isPlaying && <div className="live-badge">预览中</div>}
      </div>
    </div>
  );
}

function AssetDrawer({
  imageScenes,
  importingSceneId,
  mediaFiles,
  mediaMeta,
  mediaPreviewUrls,
  onClearAllCandidates,
  onClearSceneCandidates,
  onClose,
  onImportCandidate,
  onRemoveCandidate,
  onRemoveMedia,
  onRemoveSelectedMedia,
  onSelectClip,
  onToggleMediaSelection,
  selectedMediaIndex,
  selectedMediaIndexes
}) {
  const candidateItems = imageScenes.flatMap((scene) => (scene.candidates || []).map((candidate) => ({ scene, candidate, key: candidateStableKey(candidate) })));
  return (
    <div className="asset-drawer-backdrop" role="presentation">
      <aside className="asset-drawer" aria-label="素材大窗口">
        <div className="drawer-head">
          <div><strong>素材大窗口</strong><span>查看已导入素材和候选图片</span></div>
          <button onClick={onClose} type="button">关闭</button>
        </div>
        <section>
          <div className="drawer-section-title"><span>已导入素材 · {mediaFiles.length} 张</span><button disabled={!selectedMediaIndexes.length} onClick={onRemoveSelectedMedia} type="button">移除所选</button></div>
          <div className="drawer-grid">
            {mediaFiles.map((file, index) => (
              <div className={selectedMediaIndex === index ? "drawer-card active" : "drawer-card"} key={`${file.name}-${index}`}>
                <div className="drawer-thumb">{file.type.startsWith("video") ? <video muted src={mediaPreviewUrls[index]} /> : <img alt="" src={mediaPreviewUrls[index]} />}</div>
                <strong>{file.name}</strong>
                <span>{sourceLabel(mediaMeta[index])}</span>
                <div className="drawer-card-actions">
                  <button onClick={() => onSelectClip(index)} type="button">放入轨道</button>
                  <button onClick={() => onToggleMediaSelection(index)} type="button">{selectedMediaIndexes.includes(index) ? "取消" : "选择"}</button>
                  <button onClick={() => onRemoveMedia(index)} type="button">移除</button>
                </div>
              </div>
            ))}
            {!mediaFiles.length && <div className="drawer-empty">还没有导入素材</div>}
          </div>
        </section>
        <section>
          <div className="drawer-section-title"><span>候选图片 · {candidateItems.length} 张</span><button disabled={!candidateItems.length} onClick={onClearAllCandidates} type="button">清空候选</button></div>
          <div className="drawer-grid">
            {candidateItems.map(({ scene, candidate, key }) => (
              <div className="drawer-card candidate" key={`${scene.id}-${key}`}>
                <div className="drawer-thumb"><img alt={candidate.title || scene.searchQuery} src={candidateDisplayUrl(candidate)} /></div>
                <strong>{sourceLabel(candidate)} · {candidate.width && candidate.height ? `${candidate.width}x${candidate.height}` : "尺寸未知"}</strong>
                <span>{candidate.matchReason || scene.searchQuery}</span>
                <div className="drawer-card-actions">
                  <button disabled={importingSceneId === `${scene.id}:${key}`} onClick={() => onImportCandidate(scene, candidate)} type="button">
                    {importingSceneId === `${scene.id}:${key}` ? "导入中" : "选这张"}
                  </button>
                  <button onClick={() => onRemoveCandidate(scene, candidate)} type="button">删除</button>
                  <button onClick={() => onClearSceneCandidates(scene)} type="button">清本场</button>
                </div>
              </div>
            ))}
            {!candidateItems.length && <div className="drawer-empty">高质量找图后，候选图片会显示在这里</div>}
          </div>
        </section>
      </aside>
    </div>
  );
}

function Timeline({ clips, files, mediaMeta, mediaPreviewUrls, onInsertMedia, onMove, onResize, onSelect, onTimelineZoom, playhead, selectedClip, timelineZoom, totalDuration }) {
  const pixelsPerSecond = clamp(Number(timelineZoom) || timelineZoomRange.default, timelineZoomRange.min, timelineZoomRange.max);
  const isCompact = pixelsPerSecond <= 22;
  const minClipWidth = pixelsPerSecond <= 12 ? 34 : pixelsPerSecond <= 22 ? 46 : pixelsPerSecond <= 34 ? 64 : 96;
  const trackWidth = clips.length ? Math.max(720, totalDuration * pixelsPerSecond, clips.length * minClipWidth) : 720;
  const timelineScrollRef = useRef(null);

  function scrollTimelineWithWheel(event) {
    const scroller = timelineScrollRef.current;
    if (!scroller || scroller.scrollWidth <= scroller.clientWidth) return;
    event.preventDefault();
    scroller.scrollLeft += event.deltaX || event.deltaY;
  }

  function startResize(event, clip) {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startDuration = clip.duration;
    const secondsPerPixel = 1 / pixelsPerSecond;
    const move = (moveEvent) => {
      const nextDuration = startDuration + (moveEvent.clientX - startX) * secondsPerPixel;
      onResize(clip.timelineIndex, nextDuration);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  }

  return (
    <div className="timeline">
      <div className="timeline-ruler">
        <span>素材时间线</span>
        <span>拖素材进轨道 · 拉右边调时长 · 总时长 {formatTime(totalDuration)}</span>
      </div>
      <div className="timeline-tools">
        <button onClick={() => onTimelineZoom(clamp(pixelsPerSecond - timelineZoomRange.step, timelineZoomRange.min, timelineZoomRange.max))} type="button">-</button>
        <input
          max={timelineZoomRange.max}
          min={timelineZoomRange.min}
          onChange={(event) => onTimelineZoom(Number(event.target.value))}
          step={timelineZoomRange.step}
          type="range"
          value={pixelsPerSecond}
        />
        <button onClick={() => onTimelineZoom(clamp(pixelsPerSecond + timelineZoomRange.step, timelineZoomRange.min, timelineZoomRange.max))} type="button">+</button>
        <button className="fit-timeline-button" onClick={() => onTimelineZoom(timelineZoomRange.min)} type="button">看全</button>
        <small>{Math.round(pixelsPerSecond)} px/s</small>
      </div>
      <div
        className="timeline-scroll"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const from = Number(event.dataTransfer.getData("application/x-timeline-index"));
          if (Number.isFinite(from)) {
            onMove(from, Math.max(0, clips.length - 1));
            return;
          }
          const mediaIndex = Number(event.dataTransfer.getData("application/x-media-index"));
          if (Number.isFinite(mediaIndex)) onInsertMedia(mediaIndex, clips.length);
        }}
        onWheel={scrollTimelineWithWheel}
        ref={timelineScrollRef}
      >
        <div className="timeline-track" style={{ width: `${trackWidth}px` }}>
          <div className="playhead" style={{ left: `${Math.min(trackWidth, Math.max(0, playhead * pixelsPerSecond))}px` }} />
          {clips.map((clip, timelineIndex) => (
            <div
              className={`${selectedClip === timelineIndex ? "timeline-clip active" : "timeline-clip"}${isCompact ? " compact" : ""}`}
              draggable
              key={clip.id || `${clip.index}-${timelineIndex}`}
              onClick={() => onSelect(timelineIndex)}
              onDragOver={(event) => event.preventDefault()}
              onDragStart={(event) => {
                event.dataTransfer.clearData();
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("application/x-timeline-index", String(timelineIndex));
              }}
              onDrop={(event) => {
                event.preventDefault();
                event.stopPropagation();
                const from = Number(event.dataTransfer.getData("application/x-timeline-index"));
                if (Number.isFinite(from) && from !== timelineIndex) {
                  onMove(from, timelineIndex);
                  return;
                }
                const mediaIndex = Number(event.dataTransfer.getData("application/x-media-index"));
                if (Number.isFinite(mediaIndex)) {
                  onInsertMedia(mediaIndex, timelineIndex);
                  return;
                }
              }}
              role="button"
              style={{ width: `${Math.max(minClipWidth, clip.duration * pixelsPerSecond)}px` }}
              tabIndex={0}
            >
              <div className="timeline-thumb">
                {files[clip.index]?.type.startsWith("video") ? <video muted src={mediaPreviewUrls[clip.index]} /> : <img alt="" src={mediaPreviewUrls[clip.index]} />}
              </div>
              <div className="timeline-clip-meta">
                <span>{files[clip.index]?.type.startsWith("video") ? "视频" : "图片"} {timelineIndex + 1}</span>
                <small>{formatTime(clip.start)} - {formatTime(clip.end)} · {formatTime(clip.duration)}</small>
                <small>{sourceLabel(mediaMeta[clip.index])}</small>
              </div>
              <span className="resize-handle" onPointerDown={(event) => startResize(event, { ...clip, timelineIndex })} title="拖动调整显示时长" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ClipInspector({ clip, file, index, mediaCount, meta, setting, onMove, onRemove, onUpdate }) {
  if (!file) return <div className="empty-inspector">先上传并选择一个素材。</div>;
  const isVideo = file.type.startsWith("video");
  return (
    <div className="inspector-section">
      <div className="section-title">{isVideo ? <Video size={18} /> : <ImagePlus size={18} />}<h2>当前片段</h2></div>
      <p className="clip-name">{file.name}</p>
      <div className="source-badge">{sourceLabel(meta)}</div>
      {clip && (
        <div className="clip-stats">
          <span>位置 {formatTime(clip.start)} - {formatTime(clip.end)}</span>
          <span>显示 {formatTime(clip.duration)}</span>
        </div>
      )}
      <details className="advanced-panel" open>
        <summary>高级调整</summary>
        <div className="settings-grid fit-settings">
          <label>画面适配<select onChange={(event) => onUpdate(index, { fit: event.target.value })} value={setting.fit || "cover"}>{fitOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
          <label>左右位置 {setting.positionX ?? 50}<input max="100" min="0" onChange={(event) => onUpdate(index, { positionX: Number(event.target.value) })} type="range" value={setting.positionX ?? 50} /></label>
          <label>上下位置 {setting.positionY ?? 50}<input max="100" min="0" onChange={(event) => onUpdate(index, { positionY: Number(event.target.value) })} type="range" value={setting.positionY ?? 50} /></label>
        </div>
        {isVideo ? (
          <div className="settings-grid">
            <label>起始秒<input min="0" onChange={(event) => onUpdate(index, { trimStart: Number(event.target.value) })} step="0.1" type="number" value={setting.trimStart ?? 0} /></label>
            <label>结束秒<input min="0" onChange={(event) => onUpdate(index, { trimEnd: event.target.value })} placeholder="留空自动" step="0.1" type="number" value={setting.trimEnd ?? ""} /></label>
          </div>
        ) : (
          <div className="settings-grid">
            <label>运动<select onChange={(event) => onUpdate(index, { motion: event.target.value })} value={setting.motion || "still"}>{motionOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
            <label>速度 {setting.speed || 50}<input max="100" min="0" onChange={(event) => onUpdate(index, { speed: Number(event.target.value) })} type="range" value={setting.speed || 50} /></label>
            <label>时长 {setting.duration || 3}s<input max="12" min="1" onChange={(event) => onUpdate(index, { duration: Number(event.target.value) })} step="0.5" type="range" value={setting.duration || 3} /></label>
          </div>
        )}
      </details>
      <div className="clip-actions">
        <button onClick={() => onMove(index, 0)} disabled={index === 0} type="button">置顶</button>
        <button onClick={() => onMove(index, Math.max(0, index - 1))} disabled={index === 0} type="button">前移</button>
        <button onClick={() => onMove(index, Math.min(mediaCount - 1, index + 1))} disabled={index === mediaCount - 1} type="button">后移</button>
        <button onClick={() => onMove(index, mediaCount - 1)} disabled={index === mediaCount - 1} type="button">置底</button>
        <button onClick={() => onRemove(index)} type="button">移出轨道</button>
      </div>
    </div>
  );
}

function CaptionInspector({ fontOptions, onAutoSegment, onScriptFile, onUpdate, script, setScript, settings, subtitleSegments }) {
  return (
    <div className="inspector-section">
      <div className="section-title"><FileText size={18} /><h2>文案字幕</h2><span>{subtitleSegments.length} 段</span></div>
      <textarea className="script-editor" value={script} onChange={(event) => setScript(event.target.value)} placeholder="粘贴文案。系统会按句号、逗号、顿号等自然停顿生成字幕，不会再按固定字数硬切。" />
      <div className="button-pair"><button className="secondary-button" onClick={onScriptFile} type="button">上传文案</button><button className="secondary-button" onClick={onAutoSegment} type="button">自动优化字幕</button></div>
      <label className="toggle-row subtitle-export-toggle">
        <input checked={settings.exportSubtitles !== false} onChange={(event) => onUpdate({ exportSubtitles: event.target.checked })} type="checkbox" />
        导出 MP4 时显示字幕
      </label>
      <div className="settings-grid subtitle-settings">
        <label>字体<select value={settings.fontFamily} onChange={(event) => onUpdate({ fontFamily: event.target.value })}>{fontOptions.map((font) => <option key={font.value} value={font.value}>{font.label}</option>)}</select></label>
        <label>字号 {settings.fontSize}<input max="72" min="16" onChange={(event) => onUpdate({ fontSize: Number(event.target.value) })} type="range" value={settings.fontSize} /></label>
        <label>颜色<input onChange={(event) => onUpdate({ color: event.target.value })} type="color" value={settings.color} /></label>
        <label>描边 {settings.outline}<input max="6" min="0" onChange={(event) => onUpdate({ outline: Number(event.target.value) })} type="range" value={settings.outline} /></label>
      </div>
    </div>
  );
}

function AudioInspector({ alignmentStatus, audioSettings, handleIndexTtsGeneratedAudioFile, handleMusicFile, handleVoiceAudioFile, indexTtsGeneratedFile, indexTtsGeneratedInputRef, indexTtsJob, indexTtsStatus, isExportingVoice, isImportingIndexTtsResult, isPreparingVoicePreview, isRefiningSubtitles, subtitleCalibrationStartedAt, musicFile, musicInputRef, musicPreviewUrl, musicAudioRef, onCancelIndexTts, onExportVoice, onGenerateIndexTts, onOpenIndexTtsOriginal, onPreviewMusic, onPreviewVoice, onRefineSubtitles, onStopMusic, onStopVoice, onUpdateAudio, providers, selectedVoices, setVoiceAudioDuration, setVoiceExportFormat, setVoiceId, setVoiceProvider, voiceAlignment, voiceAudioFile, voiceAudioInputRef, voiceAudioPreviewUrl, voiceAudioRef, voiceExportFormat, voiceId, voiceProvider }) {
  const [calibrationNow, setCalibrationNow] = useState(Date.now());
  useEffect(() => {
    if (!isRefiningSubtitles) return undefined;
    const timer = window.setInterval(() => setCalibrationNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRefiningSubtitles]);
  const usesUploadedVoice = voiceProvider === "external" || voiceProvider === "indextts";
  const indexTtsIsServerMode = Boolean(indexTtsStatus?.isServerMode);
  const canOpenIndexTtsOriginal = Boolean(indexTtsStatus?.canOpenOriginalPage);
  const uploadLabel = voiceProvider === "indextts" ? "上传音色参考音频" : "上传外部配音音频";
  const removeLabel = voiceProvider === "indextts" ? "移除参考音频" : "移除外部配音";
  const indexTtsRunning = voiceProvider === "indextts" && ["queued", "running"].includes(indexTtsJob?.status);
  const indexTtsReadyForPreview = voiceProvider !== "indextts" || Boolean(voiceAlignment?.audioUrl);
  const canExportVoice = voiceProvider === "system"
    ? Boolean(voiceId)
    : voiceProvider === "external"
      ? Boolean(voiceAudioFile)
      : Boolean(voiceAlignment?.audioUrl && voiceAlignment?.mode === "full");
  const canRunAudioRecognition = Boolean(alignmentStatus?.available && voiceAlignment?.audioUrl);
  const calibrationElapsed = isRefiningSubtitles && subtitleCalibrationStartedAt
    ? formatSeconds(Math.max(0, Math.round((calibrationNow - subtitleCalibrationStartedAt) / 1000)))
    : "00:00";
  const indexTtsBackendLabel = indexTtsStatus?.gradio?.ready
    ? indexTtsIsServerMode ? "云端 Gradio API 已连接" : "Gradio API 优先已连接"
    : indexTtsStatus?.available
      ? indexTtsIsServerMode ? "云端 Bridge 已连接" : "Bridge 已连接"
      : indexTtsStatus?.setupReady
        ? indexTtsIsServerMode ? "云端模型已准备，生成时后台会自动连接" : "模型已准备，生成时会自动连接"
        : indexTtsStatus?.enabled
          ? `未准备：${indexTtsStatus.reason || "请检查模型缓存"}`
          : "未启用";
  const alignmentHint = voiceProvider === "external"
    ? "字幕同步：默认快速同步，不影响试听和导出"
    : voiceProvider === "indextts"
      ? `IndexTTS：${indexTtsBackendLabel}；字幕默认快速同步`
      : "字幕对齐：系统配音将按字幕段逐段生成";
  return (
    <div className="inspector-section">
      <div className="section-title"><Sparkles size={18} /><h2>配音</h2></div>
      <div className="segmented">{providers.map((provider) => <button className={voiceProvider === provider.id ? "active" : ""} disabled={!provider.enabled} key={provider.id} onClick={() => setVoiceProvider(provider.id)} type="button"><span>{provider.label}</span>{provider.note && <small>{provider.note}</small>}</button>)}</div>
      {usesUploadedVoice ? (
        <>
          <button className="music-drop compact" onClick={() => voiceAudioInputRef.current?.click()} type="button"><Upload size={21} /><span>{voiceAudioFile ? voiceAudioFile.name : uploadLabel}</span></button>
          {voiceAudioFile && <button className="text-button" onClick={() => handleVoiceAudioFile(null)} type="button">{removeLabel}</button>}
          {voiceProvider === "external" && <label className="toggle-row"><input checked={audioSettings.compressVoiceSilence !== false} onChange={(event) => onUpdateAudio({ compressVoiceSilence: event.target.checked })} type="checkbox" />自动去口气 / 压缩长停顿</label>}
          <p className="hint-text">{voiceProvider === "indextts" ? (indexTtsIsServerMode ? "请上传你有权使用的音色参考音频。IndexTTS 已内置在网站后台，用户电脑不需要启动本机模型；参考音频只用于克隆音色，不会作为输出声音。" : "请上传你有权使用的音色参考音频。生成时优先调用 IndexTTS Gradio API；参考音频只用于克隆音色，不会作为输出声音。") : "请确认上传音频拥有可用授权。系统会压短过长停顿，但不会克隆或仿冒声音。"}</p>
          {voiceProvider === "indextts" && (
            <div className="indextts-actions">
              <button className="secondary-button strong-action" disabled={!voiceAudioFile || indexTtsRunning || !indexTtsStatus?.setupReady} onClick={(event) => onGenerateIndexTts("full", event)} type="button">生成完整配音</button>
              <button className="secondary-button" disabled={!voiceAudioFile || indexTtsRunning || !indexTtsStatus?.setupReady} onClick={(event) => onGenerateIndexTts("sample", event)} type="button">短试听</button>
              <button className="secondary-button" disabled={!indexTtsRunning} onClick={onCancelIndexTts} type="button">取消生成</button>
              {canOpenIndexTtsOriginal && (
                <button className="secondary-button" disabled={!indexTtsStatus?.setupReady && !indexTtsStatus?.gradio?.enabled} onClick={onOpenIndexTtsOriginal} type="button"><ExternalLink size={16} />打开原版页面</button>
              )}
            </div>
          )}
          {voiceProvider === "indextts" && canOpenIndexTtsOriginal && (
            <div className="indextts-manual-flow">
              <div className="manual-flow-title">
                <strong>原版生成音频</strong>
                <span>在原版页面生成后导回这里，用于预览和导出。</span>
              </div>
              <button className="music-drop compact" disabled={isImportingIndexTtsResult} onClick={() => indexTtsGeneratedInputRef.current?.click()} type="button">
                {isImportingIndexTtsResult ? <Loader2 className="spin" size={18} /> : <Upload size={18} />}
                <span>{indexTtsGeneratedFile ? indexTtsGeneratedFile.name : "导入原版生成音频"}</span>
              </button>
              {indexTtsGeneratedFile && (
                <button className="text-button" onClick={() => indexTtsGeneratedInputRef.current?.click()} type="button">更换生成音频</button>
              )}
              {voiceAlignment?.method?.includes("原版 IndexTTS 音频导入") && (
                <div className="status-pill ok">克隆结果：已导入，预览和导出会使用这份音频</div>
              )}
            </div>
          )}
          {voiceProvider === "indextts" && <IndexTtsProgress canOpenOriginalPage={canOpenIndexTtsOriginal} job={indexTtsJob} />}
        </>
      ) : (
        <label className="field-label">配音音色<select value={voiceId} onChange={(event) => setVoiceId(event.target.value)}>{selectedVoices.map((voice) => <option key={`${voice.provider}-${voice.id}`} value={voice.id}>{voice.label}</option>)}</select></label>
      )}
      <div className={voiceAlignment ? "status-pill ok" : "status-pill"}>
        {voiceAlignment
          ? `字幕对齐：${voiceAlignment.statusText || voiceAlignment.method || "已按文案对齐"}`
          : alignmentHint}
      </div>
      {(voiceProvider === "external" || voiceProvider === "indextts") && voiceAlignment?.audioUrl && (canRunAudioRecognition || isRefiningSubtitles) && (
        <div className="subtitle-calibration-panel">
          <button className="secondary-button" disabled={!canRunAudioRecognition || isRefiningSubtitles || indexTtsRunning} onClick={onRefineSubtitles} type="button">
            {isRefiningSubtitles ? <Loader2 className="spin" size={16} /> : <Sparkles size={16} />}
            {isRefiningSubtitles ? `识别校准中 ${calibrationElapsed}` : "识别音频校准字幕"}
          </button>
          <small>校准只调整字幕时间，不会重做配音，也不会替换原文案。</small>
        </div>
      )}
      <div className="inline-slider"><label>配音音量 {audioSettings.voiceVolume}%<input max="200" min="0" onChange={(event) => onUpdateAudio({ voiceVolume: Number(event.target.value) })} type="range" value={audioSettings.voiceVolume} /></label><div className="audition-actions"><button className="secondary-button" disabled={isPreparingVoicePreview || indexTtsRunning || !indexTtsReadyForPreview} onClick={onPreviewVoice} type="button">{isPreparingVoicePreview ? <Loader2 className="spin" size={16} /> : <Play size={16} />}{isPreparingVoicePreview ? "准备中" : "试听"}</button><button className="secondary-button" onClick={onStopVoice} type="button">停止</button></div></div>
      <div className="voice-export-panel">
        <label>导出格式
          <select value={voiceExportFormat} onChange={(event) => setVoiceExportFormat(event.target.value)}>
            {voiceExportFormats.map((format) => <option key={format.id} value={format.id}>{format.label}</option>)}
          </select>
        </label>
        <button className="secondary-button" disabled={!canExportVoice || isPreparingVoicePreview || isExportingVoice || indexTtsRunning} onClick={onExportVoice} type="button">
          {isExportingVoice ? <Loader2 className="spin" size={16} /> : <Download size={16} />}
          {isExportingVoice ? "导出中" : "导出配音音频"}
        </button>
        <small>只导出当前配音，不包含背景音乐。</small>
      </div>
      <div className="section-title music-title"><Music size={18} /><h2>背景音乐</h2></div>
      <button className="music-drop compact" onClick={() => musicInputRef.current?.click()} type="button"><Music size={21} /><span>{musicFile ? musicFile.name : "上传音乐，可选"}</span></button>
      {musicFile && <button className="text-button" onClick={() => handleMusicFile(null)} type="button">移除音乐</button>}
      <div className="inline-slider"><label>音乐音量 {audioSettings.musicVolume}%<input max="100" min="0" onChange={(event) => onUpdateAudio({ musicVolume: Number(event.target.value) })} type="range" value={audioSettings.musicVolume} /></label><div className="audition-actions"><button className="secondary-button" disabled={!musicFile} onClick={onPreviewMusic} type="button"><Play size={16} />试听</button><button className="secondary-button" disabled={!musicFile} onClick={onStopMusic} type="button">停止</button></div></div>
    </div>
  );
}

function IndexTtsProgress({ canOpenOriginalPage, job }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!job || !["queued", "running"].includes(job.status)) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [job?.id, job?.status]);
  if (!job) return <div className="indextts-progress idle">等待生成：上传参考音频后，可直接点击生成完整配音。</div>;
  const rawProgress = clamp(Number(job.progress || 0), 0, 100);
  const isSinglePass = job.generationMode === "single";
  const isSyncing = /同步字幕|快速同步/u.test(job.message || "");
  const isAligning = /识别|校准/u.test(job.message || "");
  const modeLabel = isSinglePass ? "整段生成" : job.generationMode === "aligned-segments" ? "字幕段对齐" : job.generationMode === "chunked" ? "稳定大段" : "段落";
  const startedAt = Number(job.localStartedAt || job.startedAt || 0);
  const liveElapsed = ["queued", "running"].includes(job.status) && startedAt
    ? Math.max(Number(job.elapsedSeconds || 0), Math.round((now - startedAt) / 1000))
    : Number(job.elapsedSeconds || 0);
  const estimatedProgress = ["queued", "running"].includes(job.status)
    ? (isSinglePass ? rawProgress : Math.min(92, rawProgress + liveElapsed * (job.mode === "sample" ? 0.35 : 0.05)))
    : rawProgress;
  const progress = Math.max(rawProgress, estimatedProgress);
  const liveRemaining = isSinglePass
    ? null
    : job.estimatedRemainingSeconds == null && ["queued", "running"].includes(job.status) && progress > 3
    ? Math.max(0, Math.round(liveElapsed * ((100 - progress) / Math.max(1, progress))))
    : job.estimatedRemainingSeconds;
  const statusText = {
    queued: "等待生成",
    running: job.mode === "sample" ? "生成短试听" : "生成完整配音",
    completed: "已完成",
    failed: "已失败",
    cancelled: "已取消"
  }[job.status] || job.status;
  return (
    <div className={`indextts-progress ${job.status || ""}`}>
      <div className="indextts-progress-head">
        <strong>{statusText}</strong>
        <span>{isSinglePass && ["queued", "running"].includes(job.status) ? "生成中" : `${Math.round(progress)}%`}</span>
      </div>
      <div className="indextts-bar"><i style={{ width: `${progress}%` }} /></div>
      <div className="indextts-meta">
        <span>{modeLabel} {job.currentIndex || 0}/{job.total || 0}</span>
        <span>已用 {formatSeconds(liveElapsed)}</span>
        <span>{isSinglePass && ["queued", "running"].includes(job.status) ? (isAligning ? "识别校准中" : isSyncing ? "快速同步字幕" : "模型生成中") : `剩余 ${liveRemaining == null ? "估算中" : formatSeconds(liveRemaining)}`}</span>
      </div>
      {job.diagnostics && (
        <div className="indextts-meta diagnostics">
          <span>字数 {job.diagnostics.textChars || job.diagnostics.requestedTextChars || 0}</span>
          <span>后端 {job.diagnostics.activeBackend === "gradio" ? "Gradio API" : job.diagnostics.activeBackend === "bridge" ? "Bridge" : job.diagnostics.activeBackend === "gradio-pending" ? "检测 Gradio API" : job.diagnostics.backendPreference || "IndexTTS"}</span>
          <span>引擎 {job.diagnostics.activeEngine || job.diagnostics.enginePreference || "IndexTTS"}</span>
          {job.diagnostics.attemptedApiName ? <span>接口 {job.diagnostics.attemptedApiName}</span> : null}
          {job.diagnostics.audioDuration ? <span>音频 {formatSeconds(job.diagnostics.audioDuration)}</span> : null}
          {job.diagnostics.alignmentBackend ? <span>对齐 {job.diagnostics.alignmentBackend === "whisper-cpp" ? "音频识别" : job.diagnostics.alignmentBackend === "fast-local" ? "快速同步" : job.diagnostics.alignmentBackend}</span> : null}
          {job.diagnostics.alignmentMatchRatio != null ? <span>匹配 {Math.round(Number(job.diagnostics.alignmentMatchRatio || 0) * 100)}%</span> : null}
          {job.diagnostics.totalRtf || job.diagnostics.lastRtf ? <span>RTF {(job.diagnostics.totalRtf || job.diagnostics.lastRtf).toFixed(1)}</span> : null}
        </div>
      )}
      {job.currentText && <p>正在生成：{job.currentText}</p>}
      {job.message && <small>{job.message}</small>}
      {canOpenOriginalPage && isSinglePass && ["queued", "running"].includes(job.status) && liveElapsed > 180 && (
        <small>如果这里等待太久，可以点“打开原版页面”生成，然后把下载的音频导入回来。</small>
      )}
      {job.error && <div className="scene-warning">{job.error}</div>}
    </div>
  );
}

function createTimelineClip(mediaIndex, file, setting = defaultMediaSetting) {
  return normalizeTimelineClip({
    id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    index: mediaIndex,
    setting: { ...defaultMediaSetting, ...(setting || {}) }
  }, file);
}

function normalizeTimelineClip(clip, file) {
  const setting = { ...defaultMediaSetting, ...(clip?.setting || {}) };
  const duration = file?.type?.startsWith("video") ? videoPreviewDuration(setting) : Number(setting.duration || 3);
  return {
    id: clip?.id || `clip-${cryptoRandomId()}`,
    index: Number(clip?.index) || 0,
    setting: { ...setting, duration: Math.max(0.5, Number(duration) || 3) }
  };
}

function cryptoRandomId() {
  return Math.random().toString(36).slice(2, 10);
}

function buildTimeline(files, settings, clips = []) {
  const sourceClips = clips.length
    ? clips
    : files.map((file, index) => createTimelineClip(index, file, settings[index] || defaultMediaSetting));
  let cursor = 0;
  return sourceClips
    .filter((clip) => files[clip.index])
    .map((clip, timelineIndex) => {
    const file = files[clip.index];
    const setting = { ...defaultMediaSetting, ...(clip.setting || settings[clip.index] || {}) };
    const start = cursor;
    const duration = file.type.startsWith("video") ? videoPreviewDuration(setting) : Number(setting.duration || 3);
    cursor += Math.max(0.5, duration);
    return {
      ...clip,
      timelineIndex,
      setting: { ...setting, duration: Math.max(0.5, duration) },
      start,
      end: cursor,
      duration: Math.max(0.5, duration)
    };
  });
}

function fitTimelineToDuration(timeline, duration) {
  const total = timeline.length ? timeline[timeline.length - 1].end : 0;
  if (!timeline.length || !duration || duration <= total + 0.1) return timeline;
  const scale = duration / Math.max(0.1, total);
  let cursor = 0;
  return timeline.map((clip, index) => {
    const clipDuration = index === timeline.length - 1 ? Math.max(0.5, duration - cursor) : Math.max(0.5, clip.duration * scale);
    const next = { ...clip, start: cursor, end: cursor + clipDuration, duration: clipDuration, setting: { ...(clip.setting || defaultMediaSetting), duration: clipDuration } };
    cursor = next.end;
    return next;
  });
}

function videoPreviewDuration(setting) {
  const start = Number(setting.trimStart || 0);
  const end = Number(setting.trimEnd);
  if (Number.isFinite(end) && end > start + 0.2) return end - start;
  return Number(setting.duration || 3);
}

function buildSubtitleSegments(script, totalDuration, aspectRatio, fontSize) {
  const parts = naturalCaptionParts(script, aspectRatio, fontSize);
  if (!parts.length || !totalDuration) return [];
  const totalWeight = parts.reduce((sum, part) => sum + Math.max(4, part.length), 0);
  let cursor = 0;
  return parts.map((text, index) => {
    const duration = index === parts.length - 1 ? totalDuration - cursor : totalDuration * (Math.max(4, text.length) / totalWeight);
    const segment = { text, start: cursor, end: Math.min(totalDuration, cursor + duration) };
    cursor = segment.end;
    return segment;
  });
}

function estimateSubtitlePreviewDuration(script, aspectRatio, fontSize) {
  const parts = naturalCaptionParts(script, aspectRatio, fontSize);
  if (!parts.length) return 0;
  const textWeight = parts.reduce((sum, part) => sum + Math.max(4, captionLength(part)), 0);
  return Math.max(3, Math.min(180, textWeight * 0.22 + parts.length * 0.45));
}

function imageSearchQueries(script, aspectRatio, fontSize) {
  const captionCandidates = naturalCaptionParts(script, aspectRatio, fontSize).flatMap((item) => searchTermsForText(item));
  const rawCandidates = script.split(/\n|。|！|？|\.|!|\?|，|,|、|；|;|：|:/).flatMap((item) => searchTermsForText(item));
  return uniqueMeaningfulTerms([...captionCandidates, ...rawCandidates]).slice(0, 12);
}

function previewSubtitleChars(aspectRatio, fontSize) {
  const base = aspectRatio === "16:9" ? 19 : aspectRatio === "1:1" ? 13 : 10;
  return Math.max(5, Math.min(24, Math.floor(base * (32 / Math.max(16, fontSize)))));
}

function naturalCaptionParts(value, aspectRatio, fontSize) {
  const normalized = value.replace(/\r/g, "").replace(/[ \t]+/g, " ").trim();
  if (!normalized) return [];
  const maxChars = captionSegmentLimit(aspectRatio, fontSize);
  const parts = normalized
    .split(/\n+/)
    .flatMap((block) => splitByStrongPause(block))
    .flatMap((part) => splitBySoftPause(part, aspectRatio, fontSize))
    .map((part) => part.trim())
    .filter(Boolean);
  return mergeShortCaptionParts(parts, maxChars);
}

function splitByStrongPause(text) {
  return text.match(/[^。！？.!?；;]+[。！？.!?；;]?/g) || [text];
}

function splitBySoftPause(text, aspectRatio, fontSize) {
  const clean = text.trim();
  if (!clean) return [];
  const maxChars = captionSegmentLimit(aspectRatio, fontSize);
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

function captionLength(text) {
  return Array.from(String(text || "").replace(/\s+/g, "")).length;
}

function captionSegmentLimit(aspectRatio, fontSize) {
  return previewSubtitleChars(aspectRatio, fontSize);
}

function getActiveClip(timeline, playhead) {
  const clip = timeline.find((item) => playhead >= item.start && playhead < item.end) || timeline[timeline.length - 1];
  if (!clip) return null;
  return { ...clip, progress: clamp((playhead - clip.start) / Math.max(0.1, clip.duration), 0, 1) };
}

function getActiveSubtitle(segments, playhead) {
  return segments.find((segment) => playhead >= segment.start && playhead < segment.end) || null;
}

function imageMotionStyle(setting, progress) {
  const safeProgress = clamp(Number(progress) || 0, 0, 1);
  const speed = clamp((setting.speed || 50) / 100, 0, 1);
  const travel = 12 + speed * 22;
  const zoom = 1 + speed * 0.18;
  if (setting.motion === "left") return { transform: `scale(${zoom}) translateX(${travel * (0.5 - safeProgress)}%)` };
  if (setting.motion === "right") return { transform: `scale(${zoom}) translateX(${travel * (safeProgress - 0.5)}%)` };
  if (setting.motion === "zoomIn") return { transform: `scale(${1 + safeProgress * speed * 0.22})` };
  if (setting.motion === "zoomOut") return { transform: `scale(${1.18 - safeProgress * speed * 0.18})` };
  return { transform: "scale(1.04)" };
}

function mediaObjectFitStyle(setting) {
  const fit = setting?.fit === "contain" ? "contain" : "cover";
  const x = clamp(Number(setting?.positionX ?? 50), 0, 100);
  const y = clamp(Number(setting?.positionY ?? 50), 0, 100);
  return {
    objectFit: fit,
    objectPosition: `${x}% ${y}%`
  };
}

function previewFontFamily(fontFamily) {
  if (fontFamily === "Source Han Sans SC" || fontFamily === "Noto Sans CJK SC") {
    return '"Source Han Sans SC", "Noto Sans CJK SC", "思源黑体", "PingFang SC", "Heiti SC", sans-serif';
  }
  if (fontFamily === "Source Han Serif SC") {
    return '"Source Han Serif SC", "Noto Serif CJK SC", "思源宋体", "Songti SC", serif';
  }
  if (fontFamily === "Noto Serif CJK SC") {
    return '"Noto Serif CJK SC", "Source Han Serif SC", "思源宋体", "Songti SC", serif';
  }
  if (fontFamily === "Microsoft YaHei") {
    return '"Microsoft YaHei", "PingFang SC", "Heiti SC", sans-serif';
  }
  if (fontFamily === "SimHei") {
    return '"SimHei", "Heiti SC", "PingFang SC", sans-serif';
  }
  if (fontFamily === "SimSun") {
    return '"SimSun", "Songti SC", "Source Han Serif SC", serif';
  }
  if (fontFamily === "STFangsong") {
    return '"STFangsong", "FangSong", "Songti SC", serif';
  }
  return fontFamily;
}

function imageSearchUrl(query) {
  const clean = String(query || "").trim();
  return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(clean)}`;
}

function buildSceneCandidateQueries(scene, exhaustive = false) {
  const current = [...(scene.keywords || []), ...searchTermsForText(scene.text || "")];
  const context = [...(scene.contextKeywords || []), ...searchTermsForText(scene.contextText || "")];
  const theme = scene.theme || {};
  const themeTerms = uniqueMeaningfulTerms([theme.primary, ...(theme.visualKeywords || []), ...(theme.primaryKeywords || theme.keywords || []), theme.fallbackQuery]);
  const useThemeFirst = scene.sceneUsesThemeFallback;
  const primary = (useThemeFirst ? themeTerms[0] : current[0]) || context[0] || compactSearchText(scene.text || "").slice(0, 10) || "视频配图";
  const secondary = uniqueMeaningfulTerms([...(useThemeFirst ? themeTerms.slice(1) : current.slice(1)), ...context]).slice(0, 4).join(" ");
  const sceneFirst = [
    `${current.slice(0, 4).join(" ")} ${theme.primary || ""} 高清 实景 摄影 无水印`,
    ...(scene.searchQueries || []),
    scene.searchQuery,
    scene.contextQuery,
    `${primary} ${secondary} 高清 实景 摄影 无水印`,
    `${primary} ${context.slice(0, 2).join(" ")} 真实照片 高清`,
    `${uniqueMeaningfulTerms([...current, ...context, ...themeTerms]).slice(0, 4).join(" ")} 现场 实拍 高清`,
    theme.searchQuery
  ];
  const themeFirst = [
    ...buildThemePoolQueries(theme).slice(0, 2),
    theme.searchQuery,
    `${themeTerms.slice(0, 4).join(" ")} 高清 实景 摄影 无水印`,
    ...(scene.searchQueries || []),
    scene.searchQuery,
    scene.contextQuery
  ];
  const base = useThemeFirst ? themeFirst : sceneFirst;
  const fallback = [
    `${theme.fallbackQuery || primary} 高清 实景 摄影`,
    `${primary} 相关图片 高清 实景`,
    `${secondary || primary} 场景照片 高清`,
    `${context[0] || primary} ${primary} 实景 摄影`,
    `${domainFallbackForScene(scene)} 高清 实景 摄影`,
    "中国 城市 建筑 生活 实景 高清",
    "自然 风景 城市 真实照片 高清"
  ];
  return uniqueMeaningfulTerms([...(exhaustive ? [...base, ...fallback] : base)])
    .filter((query) => query.length >= 2)
    .map((query) => query.slice(0, 90))
    .slice(0, exhaustive ? 10 : 5);
}

function buildThemePoolQueries(theme = {}) {
  const primaryKeywords = theme.primaryKeywords || theme.keywords || [];
  const visualKeywords = theme.visualKeywords || [];
  const core = uniqueMeaningfulTerms([theme.primary, ...visualKeywords, ...primaryKeywords]).slice(0, 6);
  const summary = theme.summaryText || theme.summary || "";
  return uniqueMeaningfulTerms([
    `${visualKeywords.slice(0, 4).join(" ")} 高清 实景 摄影 无水印`,
    `${primaryKeywords.slice(0, 4).join(" ")} ${visualKeywords.slice(0, 2).join(" ")} 高清照片`,
    `${theme.fallbackQuery || core.join(" ")} 高清 实景`,
    `${theme.searchQuery || core.join(" ")} 真实照片`,
    `${core.slice(0, 4).join(" ")} 主体居中 可裁竖屏`,
    `${summary.slice(0, 40)} 摄影 高清`
  ])
    .map((query) => query.replace(/\s+/g, " ").trim().slice(0, 90))
    .filter((query) => query.length >= 2);
}

function themeFallbackScene(theme = {}) {
  return {
    text: theme.summaryText || theme.summary || theme.searchQuery || "",
    contextText: theme.fallbackQuery || "",
    keywords: theme.primaryKeywords || theme.keywords || [],
    contextKeywords: theme.visualKeywords || [],
    theme,
    sceneUsesThemeFallback: true
  };
}

function domainFallbackForScene(scene) {
  if (scene?.theme?.fallbackQuery) return scene.theme.fallbackQuery;
  const text = `${scene.text || ""}${scene.contextText || ""}${(scene.keywords || []).join("")}${(scene.contextKeywords || []).join("")}`;
  if (/园林|景观|庭院|绿化|公园|植物|山|自然/.test(text)) return "园林景观 公园 绿化";
  if (/机电|电气|机械|设备|电机|工程|工厂/.test(text)) return "机电设备 工程现场 工厂";
  if (/建筑|楼|道路|桥|施工|城市/.test(text)) return "城市建筑 工程现场";
  if (/学校|教育|学生|老师|课堂/.test(text)) return "学校 教育 学生 课堂";
  if (/能源|太阳能|光伏|电力|环保/.test(text)) return "新能源 环保 电力";
  return "真实生活 场景照片";
}

function compactSearchText(value) {
  return String(value)
    .replace(/[，,。！？!?；;：:“”"‘’'（）()【】\[\]{}<>《》]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function searchTermsForText(value) {
  const clean = compactSearchText(value);
  if (!clean) return [];
  const terms = extractDomainTerms(clean);
  if (captionLength(clean) <= 12) terms.push(clean);
  const chineseRuns = clean.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const run of chineseRuns) {
    const withoutParticles = removeChineseStopWords(run);
    for (const item of withoutParticles.split(/\s+/).filter(Boolean)) {
      if (item.length >= 2) terms.push(item.slice(0, 12));
    }
    const compact = withoutParticles.replace(/\s+/g, "");
    if (compact.length >= 4) terms.push(...keywordNgrams(compact));
  }
  const latinWords = clean.match(/[a-zA-Z][a-zA-Z0-9-]{2,}/g) || [];
  if (latinWords.length) terms.push(latinWords.slice(0, 4).join(" "));
  return terms.map((term) => term.trim()).filter(Boolean);
}

function extractDomainTerms(text) {
  const dictionary = [
    "窗户借景", "漏窗框景", "窗景", "借景", "园林景观", "园林", "景观", "庭院", "绿化", "公园", "花园", "植物", "草坪",
    "养老服务", "养老院", "康养社区", "康养", "养老", "适老化", "护理院", "护理", "照护", "陪护", "老人", "老年", "长者", "银发",
    "机电设备", "机电工程", "机电", "电气", "机械", "设备", "电机", "电力", "工程",
    "太阳能", "清洁能源", "新能源", "光伏", "电能", "工厂", "家庭", "城市", "乡村",
    "建筑", "道路", "桥梁", "学校", "医院", "农业", "工业", "环保", "水利", "科技"
  ];
  return dictionary.filter((word) => text.includes(word));
}

function keywordNgrams(text) {
  const terms = [];
  for (let size = Math.min(4, text.length); size >= 2; size -= 1) {
    for (let index = 0; index <= text.length - size; index += 1) {
      const term = text.slice(index, index + size);
      if (!/^[的一是在了和与及把被对就都也很更最]+$/.test(term)) terms.push(term);
    }
  }
  return terms.slice(0, 6);
}

function uniqueMeaningfulTerms(terms) {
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

function candidateUrlOptions(image) {
  const rawUrls = [
    image?.originalUrl,
    image?.fullUrl,
    image?.image,
    image?.url,
    image?.thumbnail,
    image?.thumbUrl
  ];
  const seen = new Set();
  const urls = [];
  for (const rawUrl of rawUrls) {
    const url = normalizeCandidateUrl(rawUrl);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function normalizeCandidateUrl(rawUrl) {
  const value = String(rawUrl || "").trim().replaceAll("&amp;", "&");
  if (!/^https:\/\//i.test(value)) return "";
  try {
    const url = new URL(value);
    if (/\.svg($|\?)/i.test(url.pathname)) return "";
    return url.toString();
  } catch {
    return "";
  }
}

function SearchDiagnostics({ diagnostics }) {
  const items = (diagnostics || []).slice(-5);
  if (!items.length) return null;
  return (
    <div className="search-diagnostics">
      {items.map((item, index) => (
        <span className={item.ok ? "ok" : "warn"} key={`${item.provider}-${index}`}>
          {item.provider}：{item.ok ? `${item.count || 0} 张` : item.message || "失败"}
        </span>
      ))}
    </div>
  );
}

function candidateDisplayUrl(image) {
  return normalizeCandidateUrl(image?.thumbnail) || normalizeCandidateUrl(image?.url) || normalizeCandidateUrl(image?.originalUrl) || "";
}

function candidateStableKey(image) {
  return candidateDuplicateKeys(image)[0] || `${image?.source || "image"}-${image?.title || ""}`;
}

function candidateDuplicateKeys(image) {
  const keys = [];
  const source = sourceLabel(image, image?.provider || "图片源");
  const provider = String(image?.provider || providerFromSource(source) || "").toLowerCase();
  const id = image?.id || image?.imageId || image?.photoId;
  if (provider && id) keys.push(`${provider}:id:${id}`);
  for (const url of [image?.usedUrl, image?.sourceUrl, image?.originalUrl, image?.fullUrl, image?.url, image?.thumbnail, image?.thumbUrl]) {
    const key = canonicalImageUrlKey(url);
    if (key) keys.push(`url:${key}`);
  }
  const title = String(image?.title || "").trim().toLowerCase().replace(/\s+/g, " ");
  const width = Number(image?.width) || 0;
  const height = Number(image?.height) || 0;
  if (source && title && width && height) keys.push(`title:${source}:${title}:${width}x${height}`);
  return [...new Set(keys.filter(Boolean))];
}

function mediaDuplicateKeys(meta, file = null) {
  const keys = candidateDuplicateKeys(meta);
  if (meta?.key) keys.push(String(meta.key));
  if (file?.name && file?.size) keys.push(`file:${file.name}:${file.size}`);
  return [...new Set(keys.filter(Boolean))];
}

function canonicalImageUrlKey(rawUrl) {
  const value = String(rawUrl || "").trim().replaceAll("&amp;", "&");
  if (!value) return "";
  try {
    const url = new URL(value);
    url.hash = "";
    const paramsToDrop = [
      "w", "h", "width", "height", "fit", "crop", "auto", "cs", "fm", "q", "ixid", "ixlib",
      "dl", "download", "utm_source", "utm_medium", "utm_campaign"
    ];
    paramsToDrop.forEach((param) => url.searchParams.delete(param));
    if (/pexels\.com/i.test(url.hostname)) {
      url.searchParams.delete("dpr");
      url.searchParams.delete("auto");
    }
    return `${url.hostname.replace(/^www\./, "")}${url.pathname}${url.search}`.toLowerCase();
  } catch {
    return value.toLowerCase();
  }
}

function mediaMetaFromCandidate(candidate, fallbackSource = "URL 导入") {
  const source = sourceLabel(candidate, fallbackSource);
  return {
    source,
    provider: candidate?.provider || providerFromSource(source),
    id: candidate?.id || candidate?.imageId || candidate?.photoId || "",
    title: candidate?.title || "",
    width: candidate?.width || 0,
    height: candidate?.height || 0,
    query: candidate?.query || "",
    matchReason: candidate?.matchReason || "",
    usedUrl: candidate?.usedUrl || candidateUrlOptions(candidate)[0] || "",
    sourceUrl: candidate?.sourceUrl || "",
    key: candidateStableKey(candidate)
  };
}

function summarizeSources(items) {
  return (items || []).reduce((summary, item) => {
    const source = sourceLabel(item, "");
    if (!source) return summary;
    summary[source] = (summary[source] || 0) + 1;
    return summary;
  }, {});
}

function formatSourceSummary(summary) {
  return Object.entries(summary || {})
    .map(([source, count]) => `${source} ${count} 张`)
    .join("、");
}

function normalizeMediaMeta(meta, file) {
  const source = meta?.source || "本地上传";
  return {
    source,
    provider: meta?.provider || providerFromSource(source),
    id: meta?.id || meta?.imageId || meta?.photoId || "",
    title: meta?.title || file?.name || "",
    width: meta?.width || 0,
    height: meta?.height || 0,
    query: meta?.query || "",
    matchReason: meta?.matchReason || "",
    usedUrl: meta?.usedUrl || meta?.sourceUrl || "",
    sourceUrl: meta?.sourceUrl || "",
    key: meta?.key || meta?.usedUrl || meta?.sourceUrl || `${source}-${file?.name || ""}-${file?.size || 0}`
  };
}

function sourceLabel(meta, fallback = "图片源") {
  const source = String(meta?.source || meta?.provider || fallback || "").trim();
  if (/pixabay/i.test(source)) return "Pixabay";
  if (/pexels/i.test(source)) return "Pexels";
  if (/chrome|截图/i.test(source)) return "Chrome 截图";
  if (/url|导入/i.test(source)) return "URL 导入";
  if (/本地|upload|local/i.test(source)) return "本地上传";
  return source || fallback;
}

function providerFromSource(source) {
  if (source === "Pixabay") return "pixabay";
  if (source === "Pexels") return "pexels";
  if (source === "Chrome 截图") return "chrome";
  if (source === "URL 导入") return "url";
  return "local";
}

function importedMediaKeys(metaList) {
  return (metaList || []).flatMap((meta) => mediaDuplicateKeys(meta));
}

function isClearlyIrrelevantImage(image, scene, query) {
  const sceneText = `${scene?.text || ""} ${scene?.contextText || ""} ${scene?.theme?.summaryText || ""} ${scene?.theme?.summary || ""} ${(scene?.theme?.primaryKeywords || scene?.theme?.keywords || []).join(" ")} ${(scene?.theme?.visualKeywords || []).join(" ")} ${query || ""}`;
  const title = `${image?.title || ""} ${image?.source || ""}`.toLowerCase();
  const allowHumanBody = /残疾|义肢|轮椅|康复|医疗|假肢|disabled|prosthetic|wheelchair|medical/i.test(sceneText);
  const allowBirds = /鸟|鸟类|飞鸟|动物|自然观察|bird|robin|animal/i.test(sceneText);
  const allowFood = /食物|餐|蛋糕|咖啡|茶|美食|food|cake|coffee/i.test(sceneText);
  if (!allowHumanBody && /残疾|义肢|假肢|轮椅|prosthetic|disabled|wheelchair|amputee/i.test(title)) return true;
  if (!allowBirds && /鸟|bird|robin|sparrow|eagle|parrot/i.test(title)) return true;
  if (!allowFood && /cake|coffee|food|restaurant|蛋糕|咖啡|餐厅|美食/i.test(title)) return true;
  const allowPeople = /人像|人物|游客|学生|教授|老师|讲解|people|person|tourist|student|teacher|professor/i.test(`${scene?.text || ""} ${query || ""}`);
  if (/园林|庭院|景观|假山|苏州|山水|Chinese classical garden|garden/i.test(sceneText) && /model|fashion|dress|portrait photography|photo shoot|美女|模特|写真|穿搭/i.test(title)) return true;
  if (!allowPeople && /园林|庭院|景观|假山|苏州|山水|Chinese classical garden|garden/i.test(sceneText) && /baby|infant|child portrait|portrait|people face|person|people|woman|girl|umbrella|婴儿|宝宝|儿童写真|肖像|人像|雨伞/i.test(title)) return true;
  if (/logo|icon|svg|cartoon|meme|表情包|卡通|漫画|标志|图标/i.test(title)) return true;
  return false;
}

function mergeImageCandidates(candidates) {
  const seen = new Set();
  const merged = [];
  for (const candidate of candidates) {
    const key = candidateStableKey(candidate);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(candidate);
  }
  return merged;
}

function rankImagesForQuery(images, query) {
  return [...images].sort((a, b) => imageScore(b, query) - imageScore(a, query));
}

function imageScore(image, query) {
  const haystack = `${image.title || ""} ${image.source || ""}`.toLowerCase();
  const terms = searchTermsForText(query).concat(query).map((item) => item.toLowerCase()).filter(Boolean);
  let score = 0;
  for (const term of terms) {
    if (haystack.includes(term)) score += term.length >= 4 ? 4 : 2;
  }
  if (image.source === "Wikipedia") score += 3;
  if (image.source === "Wikimedia Commons") score += 2;
  if (image.source === "DuckDuckGo Images") score += 5;
  if (image.source === "Pixabay") score += 8;
  if (image.source === "Pexels") score += 8;
  if (isClearlyIrrelevantImage(image, { text: query }, query)) score -= 80;
  if (image.width && image.height) score += Math.min(2, Math.log10(Math.max(image.width, image.height)) - 2);
  return score;
}

function candidateMatchReason(image, scene, query) {
  const title = String(image.title || "").trim();
  const themeTerms = [scene.theme?.primary, ...(scene.theme?.visualKeywords || []), ...(scene.theme?.primaryKeywords || scene.theme?.keywords || [])].filter(Boolean);
  const terms = uniqueMeaningfulTerms([...themeTerms, ...(scene.keywords || []), ...(scene.contextKeywords || []), ...searchTermsForText(query)]).slice(0, 4);
  const matched = terms.filter((term) => title.includes(term) || query.includes(term)).slice(0, 2);
  if (scene.sceneUsesThemeFallback) return `全文主题匹配：${scene.theme?.summaryText || scene.theme?.summary || matched.join("、") || "同主题画面"}；这段偏旁白/状态`;
  if (matched.length) return `匹配：${matched.join("、")}；${scene.visualHint || "按当前文案和上下文取图"}`;
  if (scene.contextText) return "当前句子较窄，已参考前后文主题筛选候选图";
  return "按当前场景搜索词筛选候选图";
}

function removeChineseStopWords(value) {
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

async function validateMediaBeforeCreate(files) {
  for (const file of files) {
    if (!file.type.startsWith("image/")) continue;
    const valid = await canPreviewImage(file);
    if (!valid) return `图片无法预览或解码：${file.name}`;
  }
  return "";
}

async function canPreviewImage(blob) {
  if (!blob || !blob.type?.startsWith("image/")) return false;
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      const valid = bitmap.width > 1 && bitmap.height > 1;
      bitmap.close?.();
      return valid;
    } catch {
      return false;
    }
  }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image.naturalWidth > 1 && image.naturalHeight > 1);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(false);
    };
    image.src = url;
  });
}

function base64ToBlob(base64, type = "image/jpeg") {
  const binary = atob(String(base64 || ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type });
}

function moveItem(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const copy = [...list];
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item);
  return copy;
}

function remapMovedIndex(index, from, to) {
  if (index === from) return to;
  if (from < to && index > from && index <= to) return index - 1;
  if (from > to && index >= to && index < from) return index + 1;
  return index;
}

function formatTime(value) {
  const safe = Math.max(0, Number(value) || 0);
  const minutes = Math.floor(safe / 60);
  const seconds = Math.floor(safe % 60);
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatSeconds(value) {
  const safe = Math.max(0, Number(value) || 0);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = Math.floor(safe % 60);
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function syncAudioToPlayhead(audio, playhead) {
  if (!audio) return;
  const maxTime = Number.isFinite(audio.duration) && audio.duration > 0 ? Math.max(0, audio.duration - 0.05) : playhead;
  const target = clamp(playhead, 0, maxTime);
  if (Math.abs(audio.currentTime - target) > 0.25) {
    try {
      audio.currentTime = target;
    } catch {
      audio.currentTime = 0;
    }
  }
}

function waitForAudioReady(audio) {
  if (!audio || audio.readyState >= 1) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(done, 4000);
    function done() {
      cleanup();
      resolve();
    }
    function fail() {
      cleanup();
      reject(new Error("配音音频加载失败，请重启网站服务后再试；如果仍失败，请换一个系统音色"));
    }
    function cleanup() {
      window.clearTimeout(timeout);
      audio.removeEventListener("loadedmetadata", done);
      audio.removeEventListener("canplay", done);
      audio.removeEventListener("error", fail);
    }
    audio.addEventListener("loadedmetadata", done, { once: true });
    audio.addEventListener("canplay", done, { once: true });
    audio.addEventListener("error", fail, { once: true });
  });
}

function snapPercent(value, snapPoints, threshold) {
  const safe = clamp(value, 8, 92);
  const target = snapPoints.find((point) => Math.abs(safe - point) <= threshold);
  return target ?? safe;
}

function safeFileName(value) {
  return String(value).replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 60) || "auto-image";
}

function imageExtensionFromType(type) {
  if (type === "image/png") return ".png";
  if (type === "image/webp") return ".webp";
  return ".jpg";
}

const rootElement = document.getElementById("root");
const appRoot = window.__autoVideoEditorRoot || createRoot(rootElement);
window.__autoVideoEditorRoot = appRoot;
appRoot.render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
