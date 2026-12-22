using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace VoicePilotOverlay
{
    internal static class Native
    {
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    }

    internal sealed class QuestionOption
    {
        public string Label = "";
        public string Description = "";
    }

    internal sealed class ApprovalView
    {
        public string Title = "";
        public string Icon = "";
        public string AllowLabel = "";
        public bool CanRemember;
    }

    internal sealed class QuestionView
    {
        public string InteractionId = "";
        public string QuestionId = "";
        public int Index = 1;
        public int Total = 1;
        public string Header = "";
        public string Question = "";
        public string Detail = "";
        public bool MultiSelect = false;
        public bool AllowCustom = true;
        public bool AllowSkip = true;
        public string SubmitLabel = "提交";
        public List<QuestionOption> Options = new List<QuestionOption>();
        public ApprovalView Approval;
    }

    internal sealed class ApprovalLayout
    {
        public Rectangle Card;
        public Rectangle Icon;
        public Rectangle Title;
        public Rectangle Prompt;
        public Rectangle Detail;
        public Rectangle Remember;
        public Rectangle Deny;
        public Rectangle Allow;
    }

    internal sealed class QuestionLayout
    {
        public int PanelHeight;
        public Rectangle HeaderRect;
        public Rectangle CounterRect;
        public Rectangle QuestionRect;
        public Rectangle DetailRect;
        public Rectangle InputLabelRect;
        public Rectangle InputOuterRect;
        public Rectangle InputBoxRect;
        public Rectangle SubmitRect;
        public Rectangle SkipRect;
        public bool HasInput;
        public bool HasSkip;
        public List<Rectangle> OptionRects = new List<Rectangle>();
        public bool HasDetail;
    }

    internal sealed class AiLayout
    {
        public int ExtraHeight;
        public Rectangle BubbleRect;
        public Rectangle TextRect;
        public Rectangle IconRect;
    }

    internal sealed class OverlayForm : Form
    {
        private const int TopGap = 0;
        private const int BarHeight = 90;
        private const int NormalWidth = 724;
        private const int QuestionWidth = 820;
        private const int ApprovalWidth = 540;
        private const int CardRadius = 27;
        private const int PillWidthDip = 184;
        private const int PillHeightDip = 48;
        private const int PillErrorWidthDip = 460;
        private static readonly Color ApprovalSurface = Color.FromArgb(251, 253, 255);
        private static readonly Color ApprovalAccent = Color.FromArgb(47, 111, 237);
        private static readonly Color ApprovalBorder = Color.FromArgb(211, 225, 246);
        private const TextFormatFlags ApprovalTextFlags = TextFormatFlags.NoPadding | TextFormatFlags.NoPrefix;

        private readonly string configPath;
        private readonly object gate = new object();
        private readonly JavaScriptSerializer serializer = new JavaScriptSerializer();
        private readonly System.Windows.Forms.Timer animTimer;
        private readonly TextBox answerBox;
        private readonly Button approveButton;
        private readonly Button denyButton;
        private readonly CheckBox rememberBox;
        private readonly float approvalScale;
        private Thread pollThread;
        private volatile bool stopping;
        private string baseUrl = "";
        private string token = "";
        private bool active;
        private bool connecting;
        private bool canInterrupt;
        private string statusLabel = "";
        private string text = "";
        private string partialText = "";
        private string turnStatus = "";
        private string aiText = "";
        private string stateError = "";
        private QuestionView question;
        private string configText = "";

        // UI-thread state.
        private QuestionView uiQuestion;
        private string uiQuestionKey = "";
        private QuestionLayout layout;
        private ApprovalLayout approvalLayout;
        private Image approvalIcon;
        private readonly HashSet<string> selectedLabels = new HashSet<string>();
        private bool submitting;
        private bool uiCanInterrupt;
        private string uiTurnStatus = "";
        private string uiAiText = "";
        private bool uiPartialActive;
        private AiLayout aiLayout;
        private bool hoverInterrupt;
        private DateTime lastInterruptAt = DateTime.MinValue;
        private int regionWidth = -1;
        private int regionHeight = -1;
        private bool uiLive;
        private bool uiIdlePill;
        private bool dismissed;
        private Point? savedPosition;
        private bool dragCandidate;
        private bool dragging;
        private bool suppressClick;
        private Point dragStartScreen;
        private Point dragStartLocation;
        private bool hoverStop;
        private bool hoverClose;
        private bool hoverPill;
        private DateTime lastStopAt = DateTime.MinValue;
        private DateTime lastStartAt = DateTime.MinValue;
        private string uiErrorText = "";
        private DateTime uiErrorUntil = DateTime.MinValue;
        private string lastSeenError = "";

        private readonly Font textFont = new Font("Microsoft YaHei UI", 11f, FontStyle.Regular, GraphicsUnit.Point);
        private readonly Font statusFont = new Font("Microsoft YaHei UI", 8.8f, FontStyle.Regular, GraphicsUnit.Point);
        private readonly Font questionFont = new Font("Microsoft YaHei UI", 11.2f, FontStyle.Regular, GraphicsUnit.Point);
        private readonly Font headerFont = new Font("Microsoft YaHei UI", 9f, FontStyle.Bold, GraphicsUnit.Point);
        private readonly Font optionFont = new Font("Microsoft YaHei UI", 10.3f, FontStyle.Bold, GraphicsUnit.Point);
        private readonly Font optionDescFont = new Font("Microsoft YaHei UI", 9f, FontStyle.Regular, GraphicsUnit.Point);
        private readonly Font hintFont = new Font("Microsoft YaHei UI", 8.5f, FontStyle.Regular, GraphicsUnit.Point);
        private readonly Font buttonFont = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold, GraphicsUnit.Point);
        private readonly Font aiFont = new Font("Microsoft YaHei UI", 10.3f, FontStyle.Regular, GraphicsUnit.Point);
        private static readonly Image WhaleLogo = LoadWhaleLogo();

        private static Image LoadWhaleLogo()
        {
            try
            {
                string logoPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "whale-logo.png");
                using (FileStream stream = File.OpenRead(logoPath))
                using (Image source = Image.FromStream(stream))
                    return new Bitmap(source);
            }
            catch { return null; }
        }

        public OverlayForm(string configPath)
        {
            this.configPath = configPath;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            Width = NormalWidth;
            Height = TopGap + BarHeight;
            BackColor = Color.FromArgb(247, 250, 255);
            Opacity = 0.97;
            DoubleBuffered = true;
            Text = "Whaley";
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);

            answerBox = new TextBox();
            answerBox.BorderStyle = BorderStyle.None;
            answerBox.BackColor = Color.FromArgb(245, 249, 255);
            answerBox.ForeColor = Color.FromArgb(25, 37, 57);
            answerBox.Font = new Font("Microsoft YaHei UI", 10.3f, FontStyle.Regular, GraphicsUnit.Point);
            answerBox.Visible = false;
            answerBox.TextChanged += delegate { Invalidate(); };
            answerBox.KeyDown += delegate(object sender, KeyEventArgs e)
            {
                if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; TrySubmit(); }
            };
            Controls.Add(answerBox);

            using (Graphics screen = Graphics.FromHwnd(IntPtr.Zero)) approvalScale = screen.DpiX / 96f;
            rememberBox = new CheckBox {
                Text = "记住对此应用的选择", Font = optionDescFont, ForeColor = Color.FromArgb(76, 95, 123),
                BackColor = ApprovalSurface, Visible = false, Cursor = Cursors.Hand,
                TabIndex = 1, UseVisualStyleBackColor = false
            };
            denyButton = CreateApprovalButton("拒绝", false, 2);
            approveButton = CreateApprovalButton("允许", true, 3);
            denyButton.Click += delegate { TryApproval("reject"); };
            approveButton.Click += delegate { TryApproval("approve"); };
            Controls.AddRange(new Control[] { rememberBox, denyButton, approveButton });

            animTimer = new System.Windows.Forms.Timer();
            animTimer.Interval = 90;
            animTimer.Tick += delegate { if (Visible) Invalidate(); };
            Load += delegate { animTimer.Start(); };
            FormClosing += delegate { stopping = true; animTimer.Stop(); };
            pollThread = new Thread(PollLoop);
            pollThread.IsBackground = true;
            pollThread.Name = "VoicePilotOverlayPoll";
            pollThread.Start();
            LoadPosition();
            UpdateWindowRegion(true);
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW
                return cp;
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                animTimer.Dispose();
                answerBox.Dispose();
                rememberBox.Dispose();
                approveButton.Dispose();
                denyButton.Dispose();
                if (approvalIcon != null) approvalIcon.Dispose();
                textFont.Dispose();
                statusFont.Dispose();
                questionFont.Dispose();
                headerFont.Dispose();
                optionFont.Dispose();
                optionDescFont.Dispose();
                hintFont.Dispose();
                buttonFont.Dispose();
                aiFont.Dispose();
            }
            base.Dispose(disposing);
        }

        private Button CreateApprovalButton(string label, bool primary, int tabIndex)
        {
            Button button = new Button {
                Text = label, Font = buttonFont, FlatStyle = FlatStyle.Flat, Visible = false,
                UseVisualStyleBackColor = false, Cursor = Cursors.Hand, TabIndex = tabIndex,
                BackColor = primary ? ApprovalAccent : Color.White,
                ForeColor = primary ? Color.White : Color.FromArgb(49, 65, 91)
            };
            button.FlatAppearance.BorderSize = primary ? 0 : 1;
            button.FlatAppearance.BorderColor = ApprovalBorder;
            button.FlatAppearance.MouseOverBackColor = primary ? Color.FromArgb(38, 98, 221) : Color.FromArgb(241, 247, 255);
            button.FlatAppearance.MouseDownBackColor = primary ? Color.FromArgb(31, 85, 198) : Color.FromArgb(231, 241, 255);
            button.SizeChanged += delegate {
                if (button.Width < 2 || button.Height < 2) return;
                using (GraphicsPath path = RoundedRect(new Rectangle(Point.Empty, button.Size), ApprovalPixels(8)))
                {
                    Region previous = button.Region;
                    button.Region = new Region(path);
                    if (previous != null) previous.Dispose();
                }
            };
            return button;
        }

        private void PollLoop()
        {
            JavaScriptSerializer js = new JavaScriptSerializer();
            while (!stopping)
            {
                try
                {
                    string cfg;
                    try { cfg = File.ReadAllText(configPath, Encoding.UTF8); }
                    catch { Thread.Sleep(300); continue; }
                    if (cfg != configText)
                    {
                        Dictionary<string, object> c = js.Deserialize<Dictionary<string, object>>(cfg);
                        if (c != null)
                        {
                            lock (gate)
                            {
                                if (c.ContainsKey("baseUrl")) baseUrl = Convert.ToString(c["baseUrl"]);
                                if (c.ContainsKey("token")) token = Convert.ToString(c["token"]);
                            }
                            configText = cfg;
                        }
                    }
                    string url, tok;
                    lock (gate) { url = baseUrl; tok = token; }
                    if (url.Length == 0 || tok.Length == 0) { Thread.Sleep(250); continue; }

                    HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url + "/api/voice-pilot/overlay/state");
                    request.Method = "GET";
                    request.Timeout = 1200;
                    request.ReadWriteTimeout = 1200;
                    request.Proxy = null;
                    request.KeepAlive = true;
                    request.Headers["X-Voice-Pilot-Token"] = tok;
                    Dictionary<string, object> state = null;
                    using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                    using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                    {
                        state = js.Deserialize<Dictionary<string, object>>(reader.ReadToEnd());
                    }
                    if (state != null) ApplyState(state);
                }
                catch { }
                bool visibleNow;
                lock (gate) { visibleNow = active || connecting || question != null; }
                Thread.Sleep(visibleNow ? 140 : 260);
            }
        }

        private static string Str(Dictionary<string, object> dict, string key)
        {
            object value;
            return dict.TryGetValue(key, out value) && value != null ? Convert.ToString(value) : "";
        }

        private QuestionView ParseQuestion(Dictionary<string, object> state)
        {
            object raw;
            if (!state.TryGetValue("question", out raw) || raw == null) return null;
            Dictionary<string, object> q = raw as Dictionary<string, object>;
            if (q == null) return null;
            QuestionView view = new QuestionView();
            view.InteractionId = Str(q, "interactionId");
            view.QuestionId = Str(q, "questionId");
            view.Header = Str(q, "header");
            view.Question = Str(q, "question");
            view.Detail = Str(q, "detail");
            object index, total, multi;
            if (q.TryGetValue("index", out index) && index != null) view.Index = Convert.ToInt32(index);
            if (q.TryGetValue("total", out total) && total != null) view.Total = Convert.ToInt32(total);
            if (q.TryGetValue("multiSelect", out multi) && multi != null) view.MultiSelect = Convert.ToBoolean(multi);
            object allowCustom, allowSkip;
            if (q.TryGetValue("allowCustom", out allowCustom) && allowCustom != null) view.AllowCustom = Convert.ToBoolean(allowCustom);
            if (q.TryGetValue("allowSkip", out allowSkip) && allowSkip != null) view.AllowSkip = Convert.ToBoolean(allowSkip);
            string submitLabel = Str(q, "submitLabel");
            if (submitLabel.Length > 0) view.SubmitLabel = submitLabel;
            object approvalRaw, canRemember;
            if (q.TryGetValue("approval", out approvalRaw) && approvalRaw is Dictionary<string, object>)
            {
                Dictionary<string, object> approval = (Dictionary<string, object>)approvalRaw;
                view.Approval = new ApprovalView {
                    Title = Str(approval, "title"), Icon = Str(approval, "icon"),
                    AllowLabel = Str(approval, "allowLabel"),
                    CanRemember = approval.TryGetValue("canRemember", out canRemember) && true.Equals(canRemember)
                };
                view.AllowCustom = false;
                view.AllowSkip = false;
                return view;
            }
            object optionsRaw;
            // Deserialize<T> materializes nested arrays as ArrayList, while
            // DeserializeObject can return object[]. Both implement IList.
            IList options = q.TryGetValue("options", out optionsRaw) ? optionsRaw as IList : null;
            if (options != null)
            {
                foreach (object item in options)
                {
                    Dictionary<string, object> od = item as Dictionary<string, object>;
                    if (od == null) continue;
                    QuestionOption option = new QuestionOption();
                    option.Label = Str(od, "label");
                    option.Description = Str(od, "description");
                    if (option.Label.Length > 0) view.Options.Add(option);
                }
            }
            return view;
        }

        private void ApplyState(Dictionary<string, object> state)
        {
            bool nextActive = state.ContainsKey("active") && Convert.ToBoolean(state["active"]);
            bool nextConnecting = state.ContainsKey("connecting") && Convert.ToBoolean(state["connecting"]);
            bool nextCanInterrupt = state.ContainsKey("canInterrupt") && Convert.ToBoolean(state["canInterrupt"]);
            string nextLabel = state.ContainsKey("statusLabel") ? Convert.ToString(state["statusLabel"]) : "";
            string nextText = state.ContainsKey("text") ? Convert.ToString(state["text"]) : "";
            string nextPartial = state.ContainsKey("partialText") ? Convert.ToString(state["partialText"]) : "";
            string nextTurnStatus = state.ContainsKey("turnStatus") ? Convert.ToString(state["turnStatus"]) : "";
            string nextAiText = state.ContainsKey("aiText") ? Convert.ToString(state["aiText"]) : "";
            string nextError = state.ContainsKey("lastError") ? Convert.ToString(state["lastError"]) : "";
            QuestionView nextQuestion = ParseQuestion(state);
            lock (gate)
            {
                active = nextActive;
                connecting = nextConnecting;
                canInterrupt = nextCanInterrupt;
                statusLabel = nextLabel ?? "";
                text = nextText ?? "";
                partialText = nextPartial ?? "";
                turnStatus = nextTurnStatus ?? "";
                aiText = nextAiText ?? "";
                stateError = nextError ?? "";
                question = nextQuestion;
            }
            try
            {
                if (!IsDisposed && IsHandleCreated) BeginInvoke(new Action(ApplyUi));
            }
            catch { }
        }

        private void ApplyUi()
        {
            if (stopping || IsDisposed) return;
            bool live, nextInterrupt;
            QuestionView nextQuestion;
            string nextTurnStatus, nextAiText, nextPartialText, nextError;
            lock (gate)
            {
                live = active || connecting;
                nextInterrupt = canInterrupt;
                nextQuestion = question;
                nextTurnStatus = turnStatus;
                nextAiText = aiText;
                nextPartialText = partialText;
                nextError = stateError;
            }
            uiCanInterrupt = nextInterrupt;
            uiTurnStatus = nextTurnStatus ?? "";
            uiPartialActive = !string.IsNullOrEmpty(nextPartialText);
            uiAiText = CleanBubbleText(nextAiText);
            uiLive = live;
            if ((nextError ?? "") != lastSeenError)
            {
                lastSeenError = nextError ?? "";
                if (lastSeenError.Length > 0) ShowError(lastSeenError);
            }
            if (uiErrorText.Length > 0 && DateTime.UtcNow >= uiErrorUntil) uiErrorText = "";
            bool idlePill = !live && nextQuestion == null;
            uiIdlePill = idlePill;
            if (!idlePill) dismissed = false;
            bool show = live || nextQuestion != null || !dismissed;
            string nextKey = nextQuestion == null ? "" : nextQuestion.InteractionId + "|" + nextQuestion.QuestionId;
            if (nextKey != uiQuestionKey)
            {
                uiQuestionKey = nextKey;
                uiQuestion = nextQuestion;
                selectedLabels.Clear();
                submitting = false;
                answerBox.Text = "";
                rememberBox.Checked = false;
                if (approvalIcon != null) approvalIcon.Dispose();
                approvalIcon = nextQuestion != null && nextQuestion.Approval != null
                    ? LoadApprovalIcon(nextQuestion.Approval.Icon) : null;
            }
            else
            {
                uiQuestion = nextQuestion;
            }

            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            int targetWidth, targetHeight;
            if (idlePill)
            {
                targetWidth = ComputePillWidth();
                targetHeight = ApprovalPixels(PillHeightDip);
                approvalLayout = null;
                layout = null;
                aiLayout = null;
            }
            else
            {
                bool hasApproval = uiQuestion != null && uiQuestion.Approval != null;
                targetWidth = hasApproval ? Math.Min(ApprovalPixels(ApprovalWidth), area.Width - 16)
                    : (uiQuestion == null ? NormalWidth : QuestionWidth);
                approvalLayout = hasApproval ? ComputeApprovalLayout(targetWidth, uiQuestion) : null;
                if (uiQuestion != null && !hasApproval)
                {
                    layout = ComputeQuestionLayout(targetWidth, uiQuestion);
                    aiLayout = null;
                }
                else
                {
                    layout = null;
                    aiLayout = !hasApproval && uiAiText.Length > 0 ? ComputeAiLayout(targetWidth, uiAiText) : null;
                }
                targetHeight = TopGap + BarHeight + (layout == null ? 0 : layout.PanelHeight) + (aiLayout == null ? 0 : aiLayout.ExtraHeight);
                if (hasApproval) targetHeight = approvalLayout.Card.Bottom + ApprovalPixels(12);
            }
            bool wasVisible = Visible;
            int oldWidth = Width;
            bool sizeChanged = Width != targetWidth || Height != targetHeight;
            if (sizeChanged)
            {
                Width = targetWidth;
                Height = targetHeight;
            }
            UpdateWindowRegion(false);
            if (layout != null && uiQuestion.AllowCustom) answerBox.Bounds = layout.InputBoxRect;
            answerBox.Visible = layout != null && uiQuestion.AllowCustom;
            UpdateApprovalControls();

            if (show)
            {
                if (!wasVisible)
                {
                    Point start = savedPosition ?? DefaultPosition(area, targetWidth, targetHeight, nextQuestion != null);
                    Location = ClampPosition(start, targetWidth, targetHeight);
                }
                else if (sizeChanged)
                {
                    int centeredX = Location.X + (oldWidth - targetWidth) / 2;
                    Location = ClampPosition(new Point(centeredX, Location.Y), targetWidth, targetHeight);
                }
                if (!Visible) Show();
                TopMost = true;
            }
            else if (Visible)
            {
                Hide();
                answerBox.Visible = false;
            }
            Invalidate();
        }

        private static Image LoadApprovalIcon(string data)
        {
            int comma = data.IndexOf(',');
            if (comma < 0 || data.Length > 300000 || !data.StartsWith("data:image/", StringComparison.OrdinalIgnoreCase)) return null;
            try
            {
                using (MemoryStream stream = new MemoryStream(Convert.FromBase64String(data.Substring(comma + 1))))
                using (Image source = Image.FromStream(stream))
                {
                    if (source.Width > 512 || source.Height > 512) return null;
                    return new Bitmap(source);
                }
            }
            catch (ArgumentException) { return null; }
            catch (FormatException) { return null; }
        }

        private int ApprovalPixels(int size)
        {
            return (int)Math.Round(size * approvalScale);
        }

        private ApprovalLayout ComputeApprovalLayout(int width, QuestionView q)
        {
            ApprovalLayout result = new ApprovalLayout();
            int inset = ApprovalPixels(12), padding = ApprovalPixels(14), gap = ApprovalPixels(8);
            int iconSize = ApprovalPixels(36);
            int top = TopGap + BarHeight + ApprovalPixels(2);
            int left = inset + padding, right = width - left;
            int y = top + padding;
            int textX = left + iconSize + ApprovalPixels(12), textWidth = right - textX;
            int titleHeight = TextRenderer.MeasureText("国Ag", optionFont, Size.Empty, ApprovalTextFlags).Height;
            result.Icon = new Rectangle(left, y, iconSize, iconSize);
            result.Title = new Rectangle(textX, y, textWidth, titleHeight);
            y += titleHeight + ApprovalPixels(3);
            int lineHeight = TextRenderer.MeasureText("国Ag", optionDescFont, Size.Empty, ApprovalTextFlags).Height;
            if (q.Question.Length > 0)
            {
                int height = Math.Min(lineHeight * 3, Math.Max(lineHeight, MeasureWrapped(q.Question, optionDescFont, textWidth).Height));
                result.Prompt = new Rectangle(textX, y, textWidth, height);
                y += height;
            }
            if (q.Detail.Length > 0)
            {
                y += ApprovalPixels(3);
                int height = Math.Min(lineHeight * 3, Math.Max(lineHeight, MeasureWrapped(q.Detail, optionDescFont, textWidth).Height));
                result.Detail = new Rectangle(textX, y, textWidth, height);
                y += height;
            }
            y = Math.Max(y, result.Icon.Bottom) + ApprovalPixels(12);
            int buttonHeight = ApprovalPixels(34);
            int allowWidth = Math.Max(ApprovalPixels(82), TextRenderer.MeasureText(q.Approval.AllowLabel, buttonFont).Width + ApprovalPixels(22));
            int denyWidth = ApprovalPixels(70);
            if (q.Approval.CanRemember)
            {
                int rememberWidth = rememberBox.GetPreferredSize(Size.Empty).Width;
                if (left + rememberWidth + gap > right - allowWidth - gap - denyWidth)
                {
                    result.Remember = new Rectangle(left, y, right - left, buttonHeight);
                    y += buttonHeight;
                }
                else result.Remember = new Rectangle(left, y, rememberWidth, buttonHeight);
            }
            result.Allow = new Rectangle(right - allowWidth, y, allowWidth, buttonHeight);
            result.Deny = new Rectangle(result.Allow.Left - gap - denyWidth, y, denyWidth, buttonHeight);
            result.Card = new Rectangle(inset, top, width - inset * 2, y + buttonHeight + padding - top);
            return result;
        }

        private void UpdateApprovalControls()
        {
            bool show = approvalLayout != null;
            if (show)
            {
                approveButton.Text = uiQuestion.Approval.AllowLabel;
                approveButton.Bounds = approvalLayout.Allow;
                denyButton.Bounds = approvalLayout.Deny;
                if (uiQuestion.Approval.CanRemember) rememberBox.Bounds = approvalLayout.Remember;
            }
            approveButton.Visible = denyButton.Visible = show;
            rememberBox.Visible = show && uiQuestion.Approval.CanRemember;
            approveButton.Enabled = denyButton.Enabled = rememberBox.Enabled = !submitting;
        }

        private static string CleanBubbleText(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) return "";
            string text = value.Replace("\r\n", "\n").Replace("\r", "\n").Replace("```", "").Replace("**", "").Replace("`", "").Trim();
            text = System.Text.RegularExpressions.Regex.Replace(text, @"[ \t]+\n", "\n");
            text = System.Text.RegularExpressions.Regex.Replace(text, @"\n{3,}", "\n\n");
            if (text.Length > 900) text = text.Substring(0, 900) + "…";
            return text;
        }

        private AiLayout ComputeAiLayout(int width, string value)
        {
            AiLayout result = new AiLayout();
            int margin = 14;
            int bubbleWidth = width - margin * 2;
            int top = TopGap + BarHeight + 8;
            int icon = 26;
            int pad = 12;
            int textX = margin + pad + icon + 10;
            int textWidth = bubbleWidth - pad * 2 - icon - 10;
            int lineHeight = TextRenderer.MeasureText("国Ag", aiFont).Height;
            int measured = MeasureWrapped(value, aiFont, textWidth).Height;
            int textHeight = Math.Min(Math.Max(measured, lineHeight), lineHeight * 3);
            int bubbleHeight = textHeight + pad * 2;
            result.BubbleRect = new Rectangle(margin, top, bubbleWidth, bubbleHeight);
            result.IconRect = new Rectangle(margin + pad, top + (bubbleHeight - icon) / 2, icon, icon);
            result.TextRect = new Rectangle(textX, top + pad, textWidth, textHeight);
            result.ExtraHeight = (top + bubbleHeight + 8) - (TopGap + BarHeight);
            return result;
        }

        private Size MeasureWrapped(string value, Font font, int width)
        {
            if (string.IsNullOrEmpty(value)) return Size.Empty;
            return TextRenderer.MeasureText(value, font, new Size(Math.Max(1, width), int.MaxValue),
                TextFormatFlags.WordBreak | TextFormatFlags.NoPadding | TextFormatFlags.NoPrefix);
        }

        private QuestionLayout ComputeQuestionLayout(int width, QuestionView q)
        {
            QuestionLayout result = new QuestionLayout();
            int side = ApprovalPixels(22);
            int inner = width - side * 2;
            int y = TopGap + BarHeight + ApprovalPixels(16);
            int headerHeight = TextRenderer.MeasureText("国Ag", headerFont, Size.Empty, ApprovalTextFlags).Height;
            result.HeaderRect = new Rectangle(side, y, inner - ApprovalPixels(82), headerHeight);
            result.CounterRect = new Rectangle(width - side - ApprovalPixels(64), y, ApprovalPixels(64), headerHeight);
            y += headerHeight + ApprovalPixels(8);

            int qHeight = Math.Min(ApprovalPixels(230), Math.Max(ApprovalPixels(22), MeasureWrapped(q.Question, questionFont, inner).Height));
            result.QuestionRect = new Rectangle(side, y, inner, qHeight);
            y += qHeight + ApprovalPixels(8);

            if (!string.IsNullOrWhiteSpace(q.Detail))
            {
                result.HasDetail = true;
                int detailHeight = Math.Min(ApprovalPixels(96), Math.Max(ApprovalPixels(18), MeasureWrapped(q.Detail, optionDescFont, inner).Height));
                result.DetailRect = new Rectangle(side, y, inner, detailHeight);
                y += detailHeight + ApprovalPixels(8);
            }

            int optionLabelHeight = TextRenderer.MeasureText("国Ag", optionFont, Size.Empty, ApprovalTextFlags).Height;
            int optionPad = ApprovalPixels(10);
            foreach (QuestionOption option in q.Options)
            {
                int descHeight = 0;
                if (!string.IsNullOrWhiteSpace(option.Description))
                    descHeight = Math.Min(ApprovalPixels(52), MeasureWrapped(option.Description, optionDescFont, inner - ApprovalPixels(58)).Height);
                int optionHeight = optionPad + optionLabelHeight + (descHeight > 0 ? ApprovalPixels(4) + descHeight : 0) + optionPad;
                Rectangle rect = new Rectangle(side, y, inner, optionHeight);
                result.OptionRects.Add(rect);
                y += optionHeight + ApprovalPixels(8);
            }

            y += ApprovalPixels(4);
            if (q.AllowCustom)
            {
                result.HasInput = true;
                int inputLabelHeight = TextRenderer.MeasureText("国Ag", hintFont, Size.Empty, ApprovalTextFlags).Height;
                result.InputLabelRect = new Rectangle(side, y, inner, inputLabelHeight);
                y += inputLabelHeight + ApprovalPixels(6);
                int boxPad = ApprovalPixels(6);
                int boxHeight = TextRenderer.MeasureText("国Ag", answerBox.Font, Size.Empty, ApprovalTextFlags).Height;
                int outerHeight = boxHeight + boxPad * 2;
                result.InputOuterRect = new Rectangle(side, y, inner, outerHeight);
                result.InputBoxRect = new Rectangle(side + ApprovalPixels(10), y + boxPad, inner - ApprovalPixels(20), boxHeight);
                y += outerHeight + ApprovalPixels(14);
            }

            int buttonHeight = ApprovalPixels(32);
            int submitWidth = ApprovalPixels(84);
            int skipWidth = ApprovalPixels(64);
            result.SubmitRect = new Rectangle(width - side - submitWidth, y, submitWidth, buttonHeight);
            if (q.AllowSkip)
            {
                result.HasSkip = true;
                result.SkipRect = new Rectangle(result.SubmitRect.X - ApprovalPixels(8) - skipWidth, y, skipWidth, buttonHeight);
            }
            y += buttonHeight + ApprovalPixels(20);
            result.PanelHeight = y - (TopGap + BarHeight);
            return result;
        }

        private void UpdateWindowRegion(bool force)
        {
            if (!force && regionWidth == Width && regionHeight == Height) return;
            try
            {
                using (GraphicsPath path = RoundedRect(new Rectangle(0, TopGap, Width - 1, Height - TopGap - 1), CardRadius))
                {
                    Region next = new Region(path);
                    Region old = Region;
                    Region = next;
                    if (old != null) old.Dispose();
                    regionWidth = Width;
                    regionHeight = Height;
                }
            }
            catch { }
        }

        private string PositionPath
        {
            get
            {
                string dir = Path.GetDirectoryName(configPath);
                return Path.Combine(string.IsNullOrEmpty(dir) ? "." : dir, "overlay-position.json");
            }
        }

        private void LoadPosition()
        {
            try
            {
                if (!File.Exists(PositionPath)) return;
                Dictionary<string, object> data = serializer.Deserialize<Dictionary<string, object>>(File.ReadAllText(PositionPath, Encoding.UTF8));
                if (data == null || !data.ContainsKey("x") || !data.ContainsKey("y")) return;
                savedPosition = new Point(Convert.ToInt32(data["x"]), Convert.ToInt32(data["y"]));
            }
            catch { }
        }

        private void SavePosition()
        {
            try
            {
                savedPosition = Location;
                File.WriteAllText(PositionPath, serializer.Serialize(new Dictionary<string, object> { { "x", Location.X }, { "y", Location.Y } }), Encoding.UTF8);
            }
            catch { }
        }

        private static Point DefaultPosition(Rectangle area, int width, int height, bool hasQuestion)
        {
            int y = area.Top + (hasQuestion ? 8 : 14);
            int x = area.Left + (area.Width - width) / 2;
            return new Point(x, y);
        }

        private static Point ClampPosition(Point pos, int width, int height)
        {
            Rectangle probe = new Rectangle(pos.X, pos.Y, Math.Max(1, width), Math.Max(1, height));
            Screen target = Screen.PrimaryScreen;
            foreach (Screen screen in Screen.AllScreens)
            {
                if (screen.WorkingArea.IntersectsWith(probe)) { target = screen; break; }
            }
            Rectangle area = target.WorkingArea;
            int maxX = Math.Max(area.Left, area.Right - width);
            int maxY = Math.Max(area.Top, area.Bottom - height);
            return new Point(Math.Max(area.Left, Math.Min(pos.X, maxX)), Math.Max(area.Top, Math.Min(pos.Y, maxY)));
        }

        private bool CanSubmit()
        {
            if (uiQuestion == null || uiQuestion.Approval != null || submitting) return false;
            return selectedLabels.Count > 0 || (uiQuestion.AllowCustom && answerBox.Text.Trim().Length > 0);
        }

        private void TrySubmit()
        {
            if (uiQuestion == null || submitting) return;
            if (!CanSubmit())
            {
                Invalidate();
                return;
            }
            submitting = true;
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["action"] = "answer";
            payload["interactionId"] = uiQuestion.InteractionId;
            payload["questionId"] = uiQuestion.QuestionId;
            payload["selected"] = new List<string>(selectedLabels).ToArray();
            payload["custom"] = uiQuestion.AllowCustom ? answerBox.Text.Trim() : "";
            PostAction(payload);
            Invalidate();
        }

        private void TrySkip()
        {
            if (uiQuestion == null || submitting || !uiQuestion.AllowSkip) return;
            submitting = true;
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["action"] = "answer";
            payload["interactionId"] = uiQuestion.InteractionId;
            payload["questionId"] = uiQuestion.QuestionId;
            payload["selected"] = new string[0];
            payload["skip"] = true;
            PostAction(payload);
            Invalidate();
        }

        private void TryApproval(string decision)
        {
            if (uiQuestion == null || uiQuestion.Approval == null || submitting) return;
            bool remember = uiQuestion.Approval.CanRemember && rememberBox.Checked;
            submitting = true;
            UpdateApprovalControls();
            PostAction(new Dictionary<string, object> {
                { "action", "answer" },
                { "interactionId", uiQuestion.InteractionId },
                { "questionId", uiQuestion.QuestionId },
                { "decision", decision },
                { "remember", remember }
            });
        }

        private void TryInterrupt()
        {
            if (!uiCanInterrupt) return;
            if ((DateTime.UtcNow - lastInterruptAt).TotalMilliseconds < 700) return;
            lastInterruptAt = DateTime.UtcNow;
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["action"] = "interrupt";
            PostAction(payload);
        }

        private void TryStart()
        {
            if ((DateTime.UtcNow - lastStartAt).TotalMilliseconds < 900) return;
            lastStartAt = DateTime.UtcNow;
            PostAction(new Dictionary<string, object> { { "action", "start" } });
        }

        private void TryStop()
        {
            if ((DateTime.UtcNow - lastStopAt).TotalMilliseconds < 700) return;
            lastStopAt = DateTime.UtcNow;
            PostAction(new Dictionary<string, object> { { "action", "stop" } });
        }

        private void DismissOverlay()
        {
            dismissed = true;
            if (Visible) Hide();
            answerBox.Visible = false;
        }

        private void ShowError(string message)
        {
            string text = (message ?? "").Trim();
            if (text.Length == 0) return;
            uiErrorText = text.Length > 120 ? text.Substring(0, 120) + "…" : text;
            uiErrorUntil = DateTime.UtcNow.AddSeconds(6);
        }

        private int ComputePillWidth()
        {
            int baseWidth = ApprovalPixels(PillWidthDip);
            if (uiErrorText.Length == 0) return baseWidth;
            int textWidth = TextRenderer.MeasureText(uiErrorText, statusFont).Width;
            int chrome = ApprovalPixels(12 + 26 + 8 + 6 + 22 + 12);
            return Math.Min(ApprovalPixels(PillErrorWidthDip), Math.Max(baseWidth, chrome + textWidth));
        }

        private Rectangle PillCloseRect()
        {
            int size = ApprovalPixels(22);
            return new Rectangle(Width - ApprovalPixels(12) - size, (Height - size) / 2, size, size);
        }

        private Rectangle StopButtonRect()
        {
            int width = ApprovalPixels(92);
            int height = ApprovalPixels(34);
            int right = Width - 46 - 15 - 8;
            return new Rectangle(right - width, TopGap + 45 - height / 2, width, height);
        }

        private bool HitStop(Point point)
        {
            return uiLive && StopButtonRect().Contains(point);
        }

        private bool CanDragAt(Point point)
        {
            if (uiIdlePill) return !PillCloseRect().Contains(point);
            if (HitStop(point) || HitStatus(point)) return false;
            return point.Y < TopGap + BarHeight;
        }

        private Rectangle StatusHitRect()
        {
            const int size = 38;
            return new Rectangle(Width - 46 - size / 2, TopGap + 47 - size / 2, size, size);
        }

        private bool CanInterruptViaStatus()
        {
            return uiCanInterrupt && !uiPartialActive && (uiTurnStatus == "waiting" || uiTurnStatus == "running");
        }

        private bool HitStatus(Point point)
        {
            return CanInterruptViaStatus() && StatusHitRect().Contains(point);
        }

        private void PostAction(Dictionary<string, object> payload)
        {
            string url, tok;
            lock (gate) { url = baseUrl; tok = token; }
            string body = serializer.Serialize(payload);
            string action = Convert.ToString(payload["action"]);
            string submittedQuestionKey = uiQuestionKey;
            string failure = "";
            ThreadPool.QueueUserWorkItem(delegate(object state)
            {
                bool succeeded = false;
                try
                {
                    HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url + "/api/voice-pilot/overlay/action");
                    request.Method = "POST";
                    request.Timeout = 2500;
                    request.ReadWriteTimeout = 2500;
                    request.Proxy = null;
                    request.ContentType = "application/json; charset=utf-8";
                    request.Headers["X-Voice-Pilot-Token"] = tok;
                    byte[] bytes = Encoding.UTF8.GetBytes(body);
                    request.ContentLength = bytes.Length;
                    using (Stream stream = request.GetRequestStream()) stream.Write(bytes, 0, bytes.Length);
                    WebResponse rawResponse = null;
                    try { rawResponse = request.GetResponse(); }
                    catch (WebException webError)
                    {
                        rawResponse = webError.Response;
                        if (rawResponse == null) throw;
                    }
                    using (WebResponse response = rawResponse)
                    using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                    {
                        Dictionary<string, object> result = serializer.Deserialize<Dictionary<string, object>>(reader.ReadToEnd());
                        if (result != null)
                        {
                            succeeded = result.ContainsKey("ok") && Convert.ToBoolean(result["ok"]);
                            if (!succeeded && result.ContainsKey("error")) failure = Convert.ToString(result["error"]);
                        }
                    }
                }
                catch { }
                try
                {
                    if (!IsDisposed && IsHandleCreated) BeginInvoke(new Action(delegate
                    {
                        if (action == "answer")
                        {
                            if (!succeeded && uiQuestionKey == submittedQuestionKey)
                            {
                                submitting = false;
                                UpdateApprovalControls();
                                Invalidate();
                            }
                        }
                        else if (action == "start" || action == "stop")
                        {
                            if (!succeeded)
                            {
                                if (!string.IsNullOrEmpty(failure)) ShowError(failure);
                                lastStartAt = DateTime.MinValue;
                                lastStopAt = DateTime.MinValue;
                                Invalidate();
                            }
                        }
                        else if (!succeeded)
                        {
                            lastInterruptAt = DateTime.MinValue;
                            Invalidate();
                        }
                    }));
                }
                catch { }
            });
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            suppressClick = false;
            if (e.Button != MouseButtons.Left) return;
            if (!CanDragAt(e.Location)) return;
            dragCandidate = true;
            dragging = false;
            dragStartScreen = Cursor.Position;
            dragStartLocation = Location;
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (e.Button != MouseButtons.Left) return;
            if (dragging)
            {
                dragging = false;
                dragCandidate = false;
                suppressClick = true;
                Point clamped = ClampPosition(Location, Width, Height);
                if (clamped != Location) Location = clamped;
                SavePosition();
                Invalidate();
                return;
            }
            dragCandidate = false;
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (dragCandidate && e.Button == MouseButtons.Left)
            {
                Point now = Cursor.Position;
                int dx = now.X - dragStartScreen.X;
                int dy = now.Y - dragStartScreen.Y;
                int threshold = Math.Max(4, ApprovalPixels(4));
                if (!dragging && (Math.Abs(dx) > threshold || Math.Abs(dy) > threshold)) dragging = true;
                if (dragging)
                {
                    Location = new Point(dragStartLocation.X + dx, dragStartLocation.Y + dy);
                    return;
                }
            }
            bool hot = HitInteractive(e.Location);
            Cursor = hot ? Cursors.Hand : (CanDragAt(e.Location) ? Cursors.SizeAll : Cursors.Default);
            bool overInterrupt = !uiIdlePill && HitStatus(e.Location);
            bool overStop = HitStop(e.Location);
            bool overClose = uiIdlePill && PillCloseRect().Contains(e.Location);
            bool overPill = uiIdlePill && !overClose;
            if (overInterrupt != hoverInterrupt || overStop != hoverStop || overClose != hoverClose || overPill != hoverPill)
            {
                hoverInterrupt = overInterrupt;
                hoverStop = overStop;
                hoverClose = overClose;
                hoverPill = overPill;
                Invalidate();
            }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (!dragging) Cursor = Cursors.Default;
            if (hoverInterrupt || hoverStop || hoverClose || hoverPill)
            {
                hoverInterrupt = false;
                hoverStop = false;
                hoverClose = false;
                hoverPill = false;
                Invalidate();
            }
        }

        private bool HitInteractive(Point point)
        {
            if (uiIdlePill) return true;
            if (HitStop(point)) return true;
            if (HitStatus(point)) return true;
            if (uiQuestion == null || layout == null) return false;
            if (layout.SubmitRect.Contains(point) && CanSubmit()) return true;
            if (layout.HasSkip && layout.SkipRect.Contains(point) && !submitting) return true;
            foreach (Rectangle rect in layout.OptionRects) if (rect.Contains(point)) return true;
            return false;
        }

        protected override void OnMouseClick(MouseEventArgs e)
        {
            base.OnMouseClick(e);
            if (dragging || suppressClick) { suppressClick = false; return; }
            if (e.Button != MouseButtons.Left) return;
            if (uiIdlePill)
            {
                if (PillCloseRect().Contains(e.Location)) { DismissOverlay(); return; }
                TryStart();
                return;
            }
            if (HitStop(e.Location)) { TryStop(); return; }
            if (HitStatus(e.Location)) { TryInterrupt(); return; }
            if (uiQuestion == null || layout == null) return;
            if (layout.SubmitRect.Contains(e.Location)) { TrySubmit(); return; }
            if (layout.HasSkip && layout.SkipRect.Contains(e.Location)) { TrySkip(); return; }
            for (int i = 0; i < layout.OptionRects.Count && i < uiQuestion.Options.Count; i++)
            {
                if (!layout.OptionRects[i].Contains(e.Location)) continue;
                string label = uiQuestion.Options[i].Label;
                if (uiQuestion.MultiSelect)
                {
                    if (selectedLabels.Contains(label)) selectedLabels.Remove(label); else selectedLabels.Add(label);
                }
                else
                {
                    selectedLabels.Clear();
                    selectedLabels.Add(label);
                }
                Invalidate();
                return;
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            bool live;
            bool partialActive;
            string label, body, status;
            lock (gate)
            {
                live = active || connecting;
                partialActive = partialText.Length > 0;
                label = statusLabel.Length > 0 ? statusLabel : (connecting ? "正在连接" : "正在聆听");
                body = partialActive ? partialText : text;
                if (body.Length == 0) body = live ? "说吧，我在听…" : "";
                status = turnStatus;
            }

            if (uiIdlePill)
            {
                DrawIdlePill(g);
                return;
            }

            using (GraphicsPath path = RoundedRect(new Rectangle(0, TopGap, Width - 1, Height - TopGap - 1), CardRadius))
            using (LinearGradientBrush fill = new LinearGradientBrush(new Rectangle(0, TopGap, Width, Height), Color.FromArgb(255, 255, 255), Color.FromArgb(242, 248, 255), 4f))
            using (Pen border = new Pen(Color.FromArgb(207, 223, 244), 1f))
            {
                g.FillPath(fill, path);
                using (SolidBrush glow = new SolidBrush(Color.FromArgb(18, 80, 162, 255)))
                    g.FillEllipse(glow, 9, TopGap + 11, 80, 69);
                g.DrawPath(border, path);
            }

            int y0 = TopGap;
            DrawWhale(g, 25, y0 + 21);
            using (SolidBrush titleBrush = new SolidBrush(partialActive ? Color.FromArgb(45, 112, 224) : Color.FromArgb(113, 127, 148)))
            using (SolidBrush bodyBrush = new SolidBrush(body == "说吧，我在听…" ? Color.FromArgb(140, 152, 170) : Color.FromArgb(25, 37, 57)))
            {
                g.DrawString(label, statusFont, titleBrush, 94, y0 + 15);
                int tick = Environment.TickCount;
                for (int i = 0; i < 3; i += 1)
                {
                    int alpha = live ? 110 + (int)(120 * (0.5 + 0.5 * Math.Sin(tick / 220.0 - i * 0.9))) : 45;
                    using (SolidBrush dot = new SolidBrush(Color.FromArgb(alpha, 60, 130, 235)))
                        g.FillEllipse(dot, 94 + statusLabelWidth(label) + 8 + i * 6, y0 + 21, 3, 3);
                }
                using (StringFormat sf = new StringFormat())
                {
                    sf.Trimming = StringTrimming.EllipsisWord;
                    sf.FormatFlags = StringFormatFlags.LineLimit;
                    g.DrawString(body, textFont, bodyBrush, new RectangleF(94, y0 + 38, uiLive ? Math.Max(120, Width - 262) : Width - 200, 46), sf);
                }
            }
            if (uiLive) DrawStopButton(g);
            if (!partialActive) DrawTurnStatus(g, status, Width - 46, y0 + 47, uiCanInterrupt, hoverInterrupt);
            if (approvalLayout != null) DrawApproval(g, uiQuestion, approvalLayout);
            else if (uiQuestion != null && layout != null) DrawQuestion(g, uiQuestion, layout);
            else if (aiLayout != null) DrawAiBubble(g, aiLayout);
        }

        private void DrawApproval(Graphics g, QuestionView q, ApprovalLayout l)
        {
            using (GraphicsPath path = RoundedRect(l.Card, ApprovalPixels(15)))
            using (SolidBrush fill = new SolidBrush(ApprovalSurface))
            using (Pen border = new Pen(ApprovalBorder))
            {
                g.FillPath(fill, path);
                g.DrawPath(border, path);
            }
            using (GraphicsPath path = RoundedRect(l.Icon, ApprovalPixels(10)))
            using (SolidBrush fill = new SolidBrush(Color.FromArgb(228, 240, 255)))
            {
                g.FillPath(fill, path);
                if (approvalIcon != null)
                {
                    GraphicsState state = g.Save();
                    try
                    {
                        g.SetClip(path, CombineMode.Intersect);
                        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        g.DrawImage(approvalIcon, l.Icon);
                    }
                    finally { g.Restore(state); }
                }
                else
                {
                    int cx = l.Icon.X + l.Icon.Width / 2, cy = l.Icon.Y + l.Icon.Height / 2;
                    int dx = ApprovalPixels(8), dy = ApprovalPixels(9);
                    using (Pen pen = new Pen(ApprovalAccent, ApprovalPixels(2)))
                    {
                        pen.LineJoin = LineJoin.Round;
                        g.DrawPolygon(pen, new Point[] {
                            new Point(cx, cy - dy), new Point(cx + dx, cy - dy / 2), new Point(cx + dx, cy + 1),
                            new Point(cx + dx / 2, cy + dy / 2), new Point(cx, cy + dy),
                            new Point(cx - dx / 2, cy + dy / 2), new Point(cx - dx, cy + 1), new Point(cx - dx, cy - dy / 2)
                        });
                    }
                }
            }
            TextRenderer.DrawText(g, q.Approval.Title, optionFont, l.Title, Color.FromArgb(25, 37, 57),
                ApprovalTextFlags | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis);
            TextFormatFlags wrapped = ApprovalTextFlags | TextFormatFlags.WordBreak | TextFormatFlags.EndEllipsis;
            if (!l.Prompt.IsEmpty) TextRenderer.DrawText(g, q.Question, optionDescFont, l.Prompt, Color.FromArgb(66, 85, 113), wrapped);
            if (!l.Detail.IsEmpty) TextRenderer.DrawText(g, q.Detail, optionDescFont, l.Detail, Color.FromArgb(98, 115, 141), wrapped);
        }

        private void DrawQuestion(Graphics g, QuestionView q, QuestionLayout l)
        {
            using (Pen divider = new Pen(Color.FromArgb(222, 233, 248), 1f))
                g.DrawLine(divider, ApprovalPixels(22), TopGap + BarHeight, Width - ApprovalPixels(22), TopGap + BarHeight);

            string header = q.Header.Length > 0 ? q.Header : "DSH 需要你的确认";
            TextRenderer.DrawText(g, header, headerFont, l.HeaderRect, Color.FromArgb(105, 121, 145),
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis);
            string counter = q.Index.ToString() + "/" + q.Total.ToString();
            TextRenderer.DrawText(g, counter, hintFont, l.CounterRect, Color.FromArgb(125, 139, 160),
                TextFormatFlags.Right | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);

            TextRenderer.DrawText(g, q.Question, questionFont, l.QuestionRect, Color.FromArgb(24, 35, 53),
                TextFormatFlags.Left | TextFormatFlags.Top | TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis | TextFormatFlags.TextBoxControl);
            if (l.HasDetail)
            {
                TextRenderer.DrawText(g, q.Detail, optionDescFont, l.DetailRect, Color.FromArgb(103, 119, 143),
                    TextFormatFlags.Left | TextFormatFlags.Top | TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis);
            }

            for (int i = 0; i < l.OptionRects.Count && i < q.Options.Count; i++)
            {
                DrawOption(g, q.Options[i], l.OptionRects[i], selectedLabels.Contains(q.Options[i].Label));
            }

            if (q.AllowCustom)
            {
                string inputLabel = q.Options.Count > 0 ? "其他回答（可选）" : "输入你的回答";
                TextRenderer.DrawText(g, inputLabel, hintFont, l.InputLabelRect, Color.FromArgb(113, 127, 148),
                    TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
                using (GraphicsPath inputPath = RoundedRect(l.InputOuterRect, ApprovalPixels(10)))
                using (SolidBrush inputFill = new SolidBrush(Color.FromArgb(245, 249, 255)))
                using (Pen inputBorder = new Pen(Color.FromArgb(207, 223, 244), 1f))
                {
                    g.FillPath(inputFill, inputPath);
                    g.DrawPath(inputBorder, inputPath);
                }
            }

            bool enabled = CanSubmit();
            using (GraphicsPath buttonPath = RoundedRect(l.SubmitRect, ApprovalPixels(10)))
            using (SolidBrush buttonFill = new SolidBrush(enabled ? Color.FromArgb(47, 111, 237) : Color.FromArgb(183, 196, 216)))
            {
                g.FillPath(buttonFill, buttonPath);
                TextRenderer.DrawText(g, q.SubmitLabel.Length > 0 ? q.SubmitLabel : "提交", buttonFont, l.SubmitRect, Color.White,
                    TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
            }
            if (q.AllowSkip)
            {
                using (GraphicsPath buttonPath = RoundedRect(l.SkipRect, ApprovalPixels(10)))
                using (SolidBrush buttonFill = new SolidBrush(Color.FromArgb(249, 251, 255)))
                using (Pen buttonBorder = new Pen(Color.FromArgb(207, 223, 244), 1f))
                {
                    g.FillPath(buttonFill, buttonPath);
                    g.DrawPath(buttonBorder, buttonPath);
                    TextRenderer.DrawText(g, "跳过", hintFont, l.SkipRect, Color.FromArgb(96, 112, 137),
                        TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
                }
            }
        }

        private void DrawOption(Graphics g, QuestionOption option, Rectangle rect, bool isSelected)
        {
            using (GraphicsPath path = RoundedRect(rect, ApprovalPixels(12)))
            using (SolidBrush fill = new SolidBrush(isSelected ? Color.FromArgb(232, 243, 255) : Color.FromArgb(247, 250, 255)))
            using (Pen border = new Pen(isSelected ? Color.FromArgb(82, 143, 239) : Color.FromArgb(215, 227, 244), 1f))
            {
                g.FillPath(fill, path);
                g.DrawPath(border, path);
            }
            int pad = ApprovalPixels(10);
            int labelHeight = TextRenderer.MeasureText("国Ag", optionFont, Size.Empty, ApprovalTextFlags).Height;
            int labelTop = rect.Y + pad;
            int markerSize = ApprovalPixels(18);
            Rectangle marker = new Rectangle(rect.X + ApprovalPixels(15), labelTop + (labelHeight - markerSize) / 2, markerSize, markerSize);
            if (isSelected)
            {
                using (SolidBrush fill = new SolidBrush(Color.FromArgb(47, 111, 237)))
                    g.FillEllipse(fill, marker);
                using (Pen check = new Pen(Color.White, 2.0f * approvalScale))
                {
                    check.StartCap = LineCap.Round;
                    check.EndCap = LineCap.Round;
                    float mx = marker.X + marker.Width / 2f;
                    float my = marker.Y + marker.Height / 2f;
                    g.DrawLines(check, new PointF[] {
                        new PointF(mx - 4f * approvalScale, my), new PointF(mx - 1f * approvalScale, my + 3f * approvalScale),
                        new PointF(mx + 4f * approvalScale, my - 3.5f * approvalScale)
                    });
                }
            }
            else
            {
                using (SolidBrush fill = new SolidBrush(Color.White))
                    g.FillEllipse(fill, marker);
                using (Pen border = new Pen(Color.FromArgb(172, 191, 217), 1.3f * approvalScale))
                    g.DrawEllipse(border, marker);
            }

            int textX = rect.X + ApprovalPixels(43);
            int textWidth = rect.Width - ApprovalPixels(57);
            Rectangle labelRect = new Rectangle(textX, labelTop, textWidth, labelHeight);
            TextRenderer.DrawText(g, option.Label, optionFont, labelRect, Color.FromArgb(25, 37, 57),
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis);
            if (!string.IsNullOrWhiteSpace(option.Description))
            {
                int descY = labelRect.Bottom + ApprovalPixels(4);
                Rectangle descRect = new Rectangle(textX, descY, textWidth, rect.Bottom - descY - pad);
                TextRenderer.DrawText(g, option.Description, optionDescFont, descRect, Color.FromArgb(112, 128, 150),
                    TextFormatFlags.Left | TextFormatFlags.Top | TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis);
            }
        }

        private void DrawAiBubble(Graphics g, AiLayout l)
        {
            using (GraphicsPath path = RoundedRect(l.BubbleRect, 16))
            using (SolidBrush fill = new SolidBrush(Color.FromArgb(235, 245, 255)))
            using (Pen border = new Pen(Color.FromArgb(197, 222, 251), 1f))
            {
                g.FillPath(fill, path);
                g.DrawPath(border, path);
            }
            GraphicsState saved = g.Save();
            try
            {
                g.TranslateTransform(l.IconRect.X - 1, l.IconRect.Y - 2);
                g.ScaleTransform(0.47f, 0.47f);
                DrawWhale(g, 0, 0);
            }
            finally
            {
                g.Restore(saved);
            }
            if (uiAiText.Length > 0)
            {
                TextRenderer.DrawText(g, uiAiText, aiFont, l.TextRect, Color.FromArgb(28, 45, 73),
                    TextFormatFlags.Left | TextFormatFlags.Top | TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis | TextFormatFlags.TextBoxControl);
            }
        }

        private void DrawTurnStatus(Graphics g, string status, float cx, float cy, bool clickable, bool hover)
        {
            if (string.IsNullOrEmpty(status)) return;
            if (status == "done")
            {
                using (SolidBrush bg = new SolidBrush(Color.FromArgb(33, 157, 108)))
                    g.FillEllipse(bg, cx - 15, cy - 15, 30, 30);
                using (Pen pen = new Pen(Color.White, 3.0f))
                {
                    pen.StartCap = LineCap.Round;
                    pen.EndCap = LineCap.Round;
                    pen.LineJoin = LineJoin.Round;
                    g.DrawLines(pen, new PointF[] { new PointF(cx - 6.5f, cy), new PointF(cx - 1.5f, cy + 4.6f), new PointF(cx + 7.2f, cy - 5.2f) });
                }
                return;
            }
            if (status == "failed")
            {
                using (SolidBrush bg = new SolidBrush(Color.FromArgb(220, 71, 78)))
                    g.FillEllipse(bg, cx - 15, cy - 15, 30, 30);
                using (Pen pen = new Pen(Color.White, 2.8f))
                {
                    pen.StartCap = LineCap.Round;
                    pen.EndCap = LineCap.Round;
                    g.DrawLine(pen, cx - 5.2f, cy - 5.2f, cx + 5.2f, cy + 5.2f);
                    g.DrawLine(pen, cx + 5.2f, cy - 5.2f, cx - 5.2f, cy + 5.2f);
                }
                return;
            }
            using (SolidBrush bg = new SolidBrush(hover && clickable ? Color.FromArgb(212, 231, 255) : Color.FromArgb(229, 239, 253)))
                g.FillEllipse(bg, cx - 15, cy - 15, 30, 30);
            using (Pen pen = new Pen(Color.FromArgb(54, 124, 237), 3.1f))
            {
                pen.StartCap = LineCap.Round;
                pen.EndCap = LineCap.Round;
                float start = (Environment.TickCount / 7) % 360;
                g.DrawArc(pen, cx - 11, cy - 11, 22, 22, start, 250);
            }
            RectangleF square = new RectangleF(cx - 4.3f, cy - 4.3f, 8.6f, 8.6f);
            using (GraphicsPath squarePath = RoundedRect(Rectangle.Round(square), 2))
            using (SolidBrush squareFill = new SolidBrush(clickable ? Color.FromArgb(44, 107, 232) : Color.FromArgb(159, 182, 214)))
            {
                g.FillPath(squareFill, squarePath);
            }
        }

        private float statusLabelWidth(string label)
        {
            try { return TextRenderer.MeasureText(label, statusFont).Width; }
            catch { return Math.Min(150, label.Length * 12); }
        }

        private static GraphicsPath RoundedRect(Rectangle rect, int radius)
        {
            GraphicsPath path = new GraphicsPath();
            int d = Math.Max(1, Math.Min(radius * 2, Math.Min(rect.Width, rect.Height)));
            path.AddArc(rect.X, rect.Y, d, d, 180, 90);
            path.AddArc(rect.Right - d, rect.Y, d, d, 270, 90);
            path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0, 90);
            path.AddArc(rect.X, rect.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        private void DrawStopButton(Graphics g)
        {
            Rectangle rect = StopButtonRect();
            using (GraphicsPath path = RoundedRect(rect, rect.Height / 2))
            using (SolidBrush fill = new SolidBrush(hoverStop ? Color.FromArgb(38, 98, 221) : ApprovalAccent))
                g.FillPath(fill, path);
            TextRenderer.DrawText(g, "停止聆听", buttonFont, rect, Color.White,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding);
        }

        private void DrawIdlePill(Graphics g)
        {
            Rectangle bounds = new Rectangle(0, 0, Width - 1, Height - 1);
            using (GraphicsPath path = RoundedRect(bounds, Height / 2))
            using (LinearGradientBrush fill = new LinearGradientBrush(new Rectangle(0, 0, Width, Height), Color.FromArgb(255, 255, 255), Color.FromArgb(242, 248, 255), 4f))
            using (Pen border = new Pen(hoverPill ? Color.FromArgb(170, 198, 240) : Color.FromArgb(207, 223, 244), 1f))
            {
                g.FillPath(fill, path);
                g.DrawPath(border, path);
            }
            int pad = ApprovalPixels(12);
            int iconSize = ApprovalPixels(26);
            DrawWhale(g, pad, (Height - iconSize) / 2f, iconSize);
            int textX = pad + iconSize + ApprovalPixels(8);
            int closeSize = ApprovalPixels(22);
            Rectangle textRect = new Rectangle(textX, 0, Math.Max(10, Width - textX - pad - closeSize - ApprovalPixels(6)), Height);
            if (uiErrorText.Length > 0)
            {
                TextRenderer.DrawText(g, uiErrorText, statusFont, textRect, Color.FromArgb(192, 57, 43),
                    TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
            }
            else
            {
                TextRenderer.DrawText(g, "点击说话", textFont, textRect, Color.FromArgb(25, 37, 57),
                    TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
            }
            Rectangle close = PillCloseRect();
            if (hoverClose)
            {
                using (SolidBrush bg = new SolidBrush(Color.FromArgb(229, 239, 253)))
                    g.FillEllipse(bg, close);
            }
            using (Pen pen = new Pen(hoverClose ? Color.FromArgb(54, 124, 237) : Color.FromArgb(130, 145, 168), Math.Max(1.5f, 1.7f * approvalScale)))
            {
                pen.StartCap = LineCap.Round;
                pen.EndCap = LineCap.Round;
                int cx = close.X + close.Width / 2;
                int cy = close.Y + close.Height / 2;
                int d = Math.Max(3, ApprovalPixels(4));
                g.DrawLine(pen, cx - d, cy - d, cx + d, cy + d);
                g.DrawLine(pen, cx + d, cy - d, cx - d, cy + d);
            }
        }

        private void DrawWhale(Graphics g, float x, float y)
        {
            DrawWhale(g, x, y, 50f);
        }

        private void DrawWhale(Graphics g, float x, float y, float size)
        {
            if (WhaleLogo == null) return;
            InterpolationMode previousMode = g.InterpolationMode;
            PixelOffsetMode previousOffset = g.PixelOffsetMode;
            try
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.DrawImage(WhaleLogo, new RectangleF(x, y, size, size));
            }
            finally { g.InterpolationMode = previousMode; g.PixelOffsetMode = previousOffset; }
        }
    }

    internal static class Program
    {
        private static void LogError(string configPath, Exception error)
        {
            try
            {
                File.AppendAllText(configPath + ".error.log", DateTime.Now.ToString("o") + " " + error.ToString() + Environment.NewLine, Encoding.UTF8);
            }
            catch { }
        }

        [STAThread]
        private static void Main(string[] args)
        {
            try { Native.SetProcessDPIAware(); } catch { }
            bool created;
            using (Mutex mutex = new Mutex(true, "Local\\DSHVoicePilotWhaleOverlay.V1", out created))
            {
                if (!created) return;
                string configPath = args.Length > 0 ? args[0] : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".dsh", "profiles", "desktop", "voice-pilot", "overlay.json");
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
                Application.ThreadException += delegate(object sender, ThreadExceptionEventArgs e) { LogError(configPath, e.Exception); };
                AppDomain.CurrentDomain.UnhandledException += delegate(object sender, UnhandledExceptionEventArgs e) { LogError(configPath, e.ExceptionObject as Exception ?? new Exception("unknown unhandled exception")); };
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new OverlayForm(configPath));
            }
        }
    }
}
