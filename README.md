# 全自动视频剪辑工具

本地运行的自动视频剪辑网页工具。支持批量上传图片/视频、上传或填写文案、选择配音、导入背景音乐、选择视频比例，并导出可用的 MP4。

## 本地开发启动

```bash
npm install
npm run dev
```

打开 Vite 显示的本地地址即可使用，默认是：

- 前端：`http://127.0.0.1:5173/`
- 后端：`http://127.0.0.1:8787`

本地开发时终端必须保持运行，网站才能访问。

## 生产构建和启动

项目已经支持由 Node 后端托管打包后的前端文件：

```bash
npm install
npm run build
npm start
```

启动后访问服务器的 `PORT` 端口即可。默认端口是 `8787`，可以在 `.env` 中修改：

```bash
PORT=8787
```

## 低成本 GPU 服务器测试路线

这个项目不是纯静态网页。IndexTTS 克隆配音、FFmpeg 导出、Pixabay/Pexels 下载图片都需要后端服务；如果希望别人在其他电脑上也能用，必须有一台长期运行的网站服务器。

第一阶段建议先用按小时计费的 GPU 机器测试，不要一开始就买长期服务器：

- 平台：RunPod、Vast.ai 或类似 GPU 租赁平台。
- GPU：优先 RTX 3090、RTX 4090、A40、L4 等，建议 24GB 显存起步。
- 硬盘：至少 80GB，推荐 100GB+。
- 系统：Ubuntu。
- 费用控制：用的时候开机，测试完及时关机或删除实例，避免持续计费。

价格需要在平台控制台看实时 `$ / hr`：

- RunPod Pricing: https://www.runpod.io/pricing
- Vast.ai Pricing Docs: https://docs.vast.ai/guides/instances/pricing

## 服务器部署步骤

### 1. 准备服务器目录

建议统一放在：

```bash
/opt/auto-video
```

目录结构建议：

```text
/opt/auto-video/
  app/        # 本项目
  index-tts/  # IndexTTS 代码、Python 环境、模型和缓存
```

### 2. 上传网站项目

把当前项目上传到服务器的 `/opt/auto-video/app`，然后在服务器执行：

```bash
cd /opt/auto-video/app
npm install
npm run build
```

### 3. 准备 IndexTTS

IndexTTS 必须部署在服务器后台，用户浏览器不需要安装或启动 IndexTTS。

服务器上建议使用 IndexTTS 官方推荐的 `uv` 方式安装依赖。进入 IndexTTS 目录后，按 IndexTTS 官方说明准备 Python 环境、模型和缓存。准备完成后，需要确认：

- `webui.py` 或后台 Bridge 可运行。
- `checkpoints` 模型文件完整。
- HuggingFace / ModelScope 辅助模型缓存完整。
- GPU 版 PyTorch 生效，否则会退回 CPU，生成会非常慢。

IndexTTS 本地目录目前约 13GB，服务器硬盘不要卡得太紧。

### 4. 配置服务器 `.env`

在服务器 `/opt/auto-video/app/.env` 中配置：

```bash
PORT=8787

PIXABAY_API_KEY=你的 Pixabay Key
PEXELS_API_KEY=你的 Pexels Key

INDEXTTS_ENABLED=true
INDEXTTS_MODE=server
INDEXTTS_PROJECT_DIR=/opt/auto-video/index-tts
# 如果服务器上的 IndexTTS 不是用 .venv/bin/python，填写实际 Python 路径
INDEXTTS_PYTHON_BIN=/opt/auto-video/index-tts/.venv/bin/python
INDEXTTS_BACKEND=gradio-first
INDEXTTS_GRADIO_ENABLED=true
INDEXTTS_GRADIO_API_BASE=http://127.0.0.1:7860
INDEXTTS_GRADIO_API_NAME=auto
INDEXTTS_BRIDGE_API_BASE=http://127.0.0.1:7862
INDEXTTS_AUTO_START=true
INDEXTTS_TIMEOUT_MS=1800000
INDEXTTS_BRIDGE_JOB_TIMEOUT_MS=14400000
INDEXTTS_START_TIMEOUT_MS=900000
INDEXTTS_ENGINE=v2-compatible
INDEXTTS_MAX_TEXT_TOKENS_PER_SEGMENT=120
INDEXTTS_NUM_BEAMS=1
INDEXTTS_TOP_K=30
INDEXTTS_TOP_P=0.8
INDEXTTS_TEMPERATURE=0.8
INDEXTTS_REPETITION_PENALTY=10
INDEXTTS_LENGTH_PENALTY=0
INDEXTTS_MAX_MEL_TOKENS=1500
INDEXTTS_DISABLE_XET=1
```

如果服务器是 NVIDIA GPU，并且 IndexTTS 环境确认支持，可以再根据实际情况启用：

```bash
INDEXTTS_DEVICE=cuda
INDEXTTS_FP16=true
```

不要把 Pixabay/Pexels Key、模型路径、缓存路径写进前端代码，也不要发给不可信的人。

### 5. 启动网站

```bash
cd /opt/auto-video/app
npm start
```

测试阶段可以先访问：

```text
http://服务器公网IP:8787/
```

稳定后再加域名、HTTPS、登录权限、上传大小限制和缓存清理策略。

## 服务器验收清单

上线测试时至少确认这些点：

- 另一台电脑能打开网站页面。
- 页面显示 Pixabay/Pexels 已配置。
- 自动找图能导入图片，并显示来源为 `Pixabay` 或 `Pexels`。
- 页面显示 IndexTTS 云端克隆可用。
- 上传参考音频和文案后，服务器能生成克隆配音。
- 预览能听到克隆配音，不播放参考音频冒充结果。
- 导出 MP4 可播放，画面、字幕、配音、音乐正常。
- 关闭用户本机 IndexTTS 后，服务器网站仍能生成配音。

## 注意事项

- 普通 CPU 服务器可以跑网页和 FFmpeg，但不适合跑 IndexTTS 克隆配音，速度会很慢。
- 公开给别人使用前，建议加登录和上传大小限制，避免服务器被滥用。
- 发布用户克隆声音前，需要确认参考音频有合法授权。
- 如果服务器部署在中国大陆并绑定公开域名，可能需要备案；海外服务器通常不需要国内备案，但国内访问速度可能波动。
- 不要直接删除 `workspace`、IndexTTS 模型、缓存或上传文件；需要清理时先生成清单再确认。

## MiniMax 配音预留

第一版默认不接入 MiniMax，避免账号、费用和额度影响本地剪辑流程。需要后续启用时，复制 `.env.example` 为 `.env`，再填写：

```bash
MINIMAX_ENABLED=true
MINIMAX_API_KEY=你的 MiniMax API Key
MINIMAX_GROUP_ID=你的 GroupId（如果 MiniMax 控制台要求）
```

未启用或没有 MiniMax API Key 时，系统只使用 macOS 本机配音，不会主动请求 MiniMax。
