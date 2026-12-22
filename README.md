<p align="center">
  <img src="companion/whale-logo.png" width="112" alt="鲸灵 Whaley" />
</p>

<h1 align="center">鲸灵 · Whaley</h1>

<p align="center"><strong>开口说话，DSH 替你操作电脑。</strong></p>
<p align="center">一条给 <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a> 用的轻量语音输入插件：说完一句，自动识别、送入对话，由 DSH 现有的 Computer Use Agent 接手。</p>

![鲸灵悬浮条](docs/preview.png)

## 它能做什么

- **动口不动手**：对着麦克风说话，识别完成的文本会自动作为用户消息进入一个新的 DSH 对话。
- **复用 DSH 的执行能力**：开应用、点界面、输文字、处理授权和确认问题，全部交给对话里已有的 Computer Use Agent，不维护第二套操作循环。
- **多种语音识别服务可选**：保留火山引擎实时识别，同时支持 DeepSeek、Groq、硅基流动、OpenAI 以及自定义 OpenAI 兼容云端接口，内置推荐配置。
- **置顶悬浮条**：实时显示你刚说的话、AI 最近的文字回复和识别状态；处理中可点击圆环中心停止当前任务，也能在悬浮条里回答确认问题。
- **隐私边界清晰**：只上传麦克风音频到你选择的服务，不上传屏幕、不监听键鼠；API Key 只存在 DSH 凭据服务中。

## 语音识别服务

在插件 **设置 → 语音识别服务** 中直接选择预设，再填入对应服务的 API Key 即可：

| 服务 | 方式 | 默认配置 | 适合 |
| --- | --- | --- | --- |
| **火山引擎 · 豆包实时语音** | 实时流式，默认选中 | `seed-asr-realtime-2.0`，服务端 VAD 断句 | 低延迟、边说边识别；已有配置直接沿用 |
| **DeepSeek 语音识别** ⭐ | 整句识别 | `https://api.deepseek.com/v1/tools/asr` | 已有 DeepSeek API Key，希望官方一站接入 |
| **Groq · Whisper** ⭐ | 整句识别 | `https://api.groq.com/openai/v1` · `whisper-large-v3-turbo` | 识别快，有免费额度 |
| **硅基流动 · SenseVoice** ⭐ | 整句识别 | `https://api.siliconflow.cn/v1` · `FunAudioLLM/SenseVoiceSmall` | 中文、粤语等识别友好 |
| **OpenAI 语音识别** | 整句识别 | `https://api.openai.com/v1` · `gpt-4o-mini-transcribe` | OpenAI 官方多语种识别 |
| **自定义 OpenAI 兼容服务** | 整句识别 | 接口地址和模型可自行填写，默认模型 `whisper-1` | 其他提供云端 OpenAI 兼容 `/audio/transcriptions` 接口的服务 |

> ⭐ 为内置推荐配置。接口地址和模型名都可以在设置里修改。

- **实时流式**（火山引擎）：边说边返回临时字幕，由服务端自动断句，延迟最低。
- **整句识别**（其他预设）：插件自动检测停顿；说完一句并静音约 **0.9 秒**后，将这一句编码为 16 kHz 单声道 WAV 上传，识别完成后发送到当前对话。没有临时字幕，每段最长约 56 秒，多句按顺序提交。
- 每个服务使用独立凭据，互不覆盖；切换服务后需填写该服务自己的 Key。

接口资料：[DeepSeek 语音识别](https://api-docs.deepseek.com/zh-cn/guides/asr/) · [Groq Speech to Text](https://console.groq.com/docs/speech-to-text) · [硅基流动 Audio Transcriptions](https://docs.siliconflow.cn/docs/api/audio-transcriptions-post) · [OpenAI Speech to Text](https://platform.openai.com/docs/guides/speech-to-text)

## 安装

### 环境要求

- Windows 10/11 x64
- DSH Desktop `^0.3.0-rc.1`（已在 `0.3.0-rc.1` 和 `0.3.0-rc.4` 上验证）
- 能访问所选语音识别服务的网络；火山引擎实时服务需要开通 `seed-asr-realtime-2.0`

### 安装步骤

1. 打开 [GitHub 仓库](https://github.com/liangmianya/dsh-whaley)，点 **Code → Download ZIP** 下载源码并解压；或者克隆源码：

   ```powershell
   git clone https://github.com/liangmianya/dsh-whaley.git
   ```

2. 打开 DSH Desktop → 左侧 **插件** → **添加插件**，选择包含 `package.json` 的 `dsh-whaley` 文件夹（**不是 zip 文件**）。
3. 启用 **鲸灵**，刷新页面或重启 DSH。左侧栏会出现 **鲸灵** 入口。
4. 打开 **鲸灵 → 设置 → 语音识别服务**，选择服务并按页面提示填写 API Key，然后返回点 **开始聆听**。

> DSH 通过本地目录引用插件，安装后不要移动或删除该文件夹。

## 使用

1. 点击 **开始聆听**。插件会读取麦克风并在工作区（优先默认工作区）的 `鲸灵` 文件夹下新建本轮工作区与会话。
2. 正常说话。每完成一句，识别文本会立即作为用户消息送给这个 DSH 会话；若 Agent 正在执行上一轮，会在最近的安全边界接管。
3. 需要看进度或处理详情时点 **打开当前对话**。也可以在顶部悬浮条直接查看语音字幕、AI 回复摘要、处理状态或回答确认问题。
4. 点 **停止聆听** 结束麦克风采集；整句服务会顺带提交当前尚未发送的一句。停止聆听不会取消 DSH 中已经运行的任务。

待机时顶部悬浮条是一个小胶囊：点胶囊直接开始聆听，按住可拖到屏幕任意位置（位置会记住），点 × 收起悬浮条（不影响对话，之后从面板开始聆听或重新加载插件会再出现）。聆听时胶囊展开为长条，右侧的 **停止聆听** 与面板按钮同效。

遇到应用授权时，可以在鲸灵悬浮条或 DSH 对话中直接点 **允许** 或 **拒绝**。只有 DSH 支持保存该应用的授权决定时，才会显示 **记住对此应用的选择**。不勾选时，允许仅对本次会话生效。

### 设置项

- **语音识别服务**：选择服务、修改整句服务的接口地址/模型名、保存该服务自己的 API Key。正在聆听时不能切换服务或修改服务配置。
- **会话提示词**：仅注入到鲸灵新建的 DSH 会话作为系统上下文，不显示为用户消息；留空即使用默认提示词。
- **模型与思考**：设置语音转写后的 DSH 对话使用哪个大模型及思考强度。这是**对话模型**，不是语音识别模型。

设置保存在 DSH profile 的 `voice-pilot/settings.json`；密钥不在此文件中，而在 DSH 凭据服务中。

## 隐私与工作方式

```text
麦克风 PCM
   │
   ├── 火山引擎：WebSocket 实时识别 ───────────┐
   │                                           │
   └── 其他服务：本地 VAD → WAV → HTTPS 整句识别 ─┤
                                               ▼
                                      最终文本 → DSH 新会话（用户消息）
                                               │
                                               ▼
                                    DSH 现有 Computer Use Agent
```

- 只上传麦克风音频，不采集或上传屏幕画面；悬浮条只是读取 DSH 会话状态的置顶窗口。
- 整句服务只会把音频、模型和对应 API Key 发往你选择的云端服务接口。
- API Key 通过 DSH 凭据服务保存，页面不回显；每个识别服务使用独立凭据键。
- 悬浮条不会再把自己排除在录屏之外，正常桌面录制可以看到它。

## 常见问题

<details>
<summary><strong>火山引擎提示连接被拒绝 / 401 / 403</strong></summary>

检查 API Key 是否有效，并确认该账号已开通火山引擎实时语音识别 `seed-asr-realtime-2.0`。
</details>

<details>
<summary><strong>选了整句服务，说了话但没有发送</strong></summary>

整句识别需要一句话结束后静音约 0.9 秒才会提交。请靠近麦克风，确认设置里的接口地址、模型和 API Key 与该服务匹配；错误会显示在鲸灵页面和悬浮条里。环境非常吵或说话音量过小时，可换用火山引擎实时服务。
</details>

<details>
<summary><strong>页面还显示旧版本 / 旧文案</strong></summary>

在 DSH 插件管理中关闭再启用「鲸灵」，或重启 DSH，然后刷新页面。若修改了 `companion/VoicePilotOverlay.cs`，需要重新编译 `VoicePilotOverlay.exe` 并重新加载插件。
</details>

<details>
<summary><strong>悬浮条在录屏里看不到？</strong></summary>

旧版本曾对悬浮窗设置 `WDA_EXCLUDEFROMCAPTURE`，会被 Windows 主动排除在截图和录屏之外。当前版本已移除；若仍看不到，请确认录屏工具没有启用「仅录制选定窗口」而把置顶窗口排除。
</details>

<details>
<summary><strong>Windows Defender 把 VoicePilotOverlay.exe 隔离了？</strong></summary>

`companion/VoicePilotOverlay.exe` 由同目录的 `VoicePilotOverlay.cs` 通过 `scripts/build-overlay.ps1` 在本机编译，没有签名，可能被 Defender 误报。可在「Windows 安全中心 → 病毒和威胁防护 → 保护历史记录」中恢复并添加排除，或直接用上面的脚本从源码重新编译验证。悬浮条不可用时，插件仍可在 DSH 对话里的卡片中操作。
</details>

## 项目结构

```text
.
├── client.js                 # 鲸灵面板、服务与 Key 设置、麦克风采集
├── index.js                  # Host 插件入口
├── cordis.patch.yml          # DSH bundle 补丁
├── package.json
├── lib/
│   ├── asr-providers.js      # 语音服务预设、推荐接口/模型
│   ├── batch-asr.js          # 本地停顿检测、WAV、整句 HTTP 调用
│   ├── runtime.js            # Host 路由、会话与语音生命周期
│   └── volc-ws.js            # 火山引擎实时 WebSocket 客户端
├── companion/
│   ├── VoicePilotOverlay.cs  # 置顶悬浮条源码
│   ├── VoicePilotOverlay.exe # 预编译的 Windows 悬浮条
│   └── whale-logo.png        # 悬浮窗圆形鲸鱼 logo
├── docs/preview.png          # 悬浮条预览
├── locale/                   # 插件显示名称与描述
└── scripts/
    ├── build-overlay.ps1     # 重新编译悬浮条
    └── package.ps1           # 生成可安装 zip
```

## 本地开发与打包

运行环境需要 Windows PowerShell 和 .NET Framework 4.x（系统自带 `csc.exe` 即可）。

```powershell
# 重新编译悬浮条（先退出正在运行的 DSH，避免 exe 被占用）
powershell -ExecutionPolicy Bypass -File scripts\build-overlay.ps1

# 生成 dist\dsh-whaley-<version>.zip
powershell -ExecutionPolicy Bypass -File scripts\package.ps1
```

修改插件后可在 DSH 插件管理中关闭再启用「鲸灵」触发热重载。JS 文件可用 `node --check` 做语法检查；`lib/batch-asr.js` 中的 `BatchUtteranceDetector` 和 `recognizeBatch` 可独立用本地 HTTP 测试替身验证，无需真实 API Key。

运行仓库自带的回归测试（授权卡片、提问选项、工作区回退，无需真实 API Key）：

```powershell
npm test
```

## 已知限制

- 整句服务没有流式临时字幕；识别质量、语种、速率限制和计费由所选服务决定。
- 静音检测是轻量的能量 VAD，默认约 0.9 秒断句，单段最长约 56 秒；嘈杂环境建议使用实时服务。
- 每个语音会话会新建一个 DSH 对话，均位于工作区（优先默认工作区）的 `鲸灵` 文件夹。
- 悬浮条状态通过本机 HTTP 轮询（约 140 ms）；DSH 退出时由子进程管理一并结束。
