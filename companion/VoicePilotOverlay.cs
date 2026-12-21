using System;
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
        private const int CardRadius = 27;

        private readonly string configPath;
        private readonly object gate = new object();
        private readonly JavaScriptSerializer serializer = new JavaScriptSerializer();
        private readonly System.Windows.Forms.Timer animTimer;
        private readonly TextBox answerBox;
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
        private QuestionView question;
        private string configText = "";

        // UI-thread state.
        private QuestionView uiQuestion;
        private string uiQuestionKey = "";
        private QuestionLayout layout;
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

            animTimer = new System.Windows.Forms.Timer();
            animTimer.Interval = 90;
            animTimer.Tick += delegate { if (Visible) Invalidate(); };
            Load += delegate { animTimer.Start(); };
            FormClosing += delegate { stopping = true; animTimer.Stop(); };
            pollThread = new Thread(PollLoop);
            pollThread.IsBackground = true;
            pollThread.Name = "VoicePilotOverlayPoll";
            pollThread.Start();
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
            object optionsRaw;
            if (q.TryGetValue("options", out optionsRaw) && optionsRaw is object[])
            {
                foreach (object item in (object[])optionsRaw)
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
            string nextTurnStatus, nextAiText, nextPartialText;
            lock (gate)
            {
                live = active || connecting;
                nextInterrupt = canInterrupt;
                nextQuestion = question;
                nextTurnStatus = turnStatus;
                nextAiText = aiText;
                nextPartialText = partialText;
            }
            uiCanInterrupt = nextInterrupt;
            uiTurnStatus = nextTurnStatus ?? "";
            uiPartialActive = !string.IsNullOrEmpty(nextPartialText);
            uiAiText = CleanBubbleText(nextAiText);
            bool show = live || nextQuestion != null;
            string nextKey = nextQuestion == null ? "" : nextQuestion.InteractionId + "|" + nextQuestion.QuestionId;
            if (nextKey != uiQuestionKey)
            {
                uiQuestionKey = nextKey;
                uiQuestion = nextQuestion;
                selectedLabels.Clear();
                submitting = false;
                answerBox.Text = "";
            }
            else
            {
                uiQuestion = nextQuestion;
            }

            int targetWidth = uiQuestion == null ? NormalWidth : QuestionWidth;
            if (uiQuestion != null)
            {
                layout = ComputeQuestionLayout(targetWidth, uiQuestion);
                aiLayout = null;
            }
            else
            {
                layout = null;
                aiLayout = uiAiText.Length > 0 ? ComputeAiLayout(targetWidth, uiAiText) : null;
            }
            int targetHeight = TopGap + BarHeight + (layout == null ? 0 : layout.PanelHeight) + (aiLayout == null ? 0 : aiLayout.ExtraHeight);
            bool sizeChanged = Width != targetWidth || Height != targetHeight;
            if (sizeChanged)
            {
                Width = targetWidth;
                Height = targetHeight;
            }
            UpdateWindowRegion(false);
            if (uiQuestion != null && layout != null)
            {
                if (uiQuestion.AllowCustom)
                {
                    answerBox.Bounds = layout.InputBoxRect;
                    answerBox.Visible = true;
                }
                else
                {
                    answerBox.Visible = false;
                }
            }
            else
            {
                answerBox.Visible = false;
            }

            if (show)
            {
                Rectangle area = Screen.PrimaryScreen.WorkingArea;
                int y = area.Top + (uiQuestion != null ? 8 : 14);
                int x = area.Left + (area.Width - Width) / 2;
                if (Location.X != x || Location.Y != y) Location = new Point(x, y);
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
            int side = 22;
            int inner = width - side * 2;
            int y = TopGap + BarHeight + 16;
            result.HeaderRect = new Rectangle(side, y, inner - 82, 20);
            result.CounterRect = new Rectangle(width - side - 64, y, 64, 20);
            y += 28;

            int qHeight = Math.Min(230, Math.Max(22, MeasureWrapped(q.Question, questionFont, inner).Height));
            result.QuestionRect = new Rectangle(side, y, inner, qHeight);
            y += qHeight + 6;

            if (!string.IsNullOrWhiteSpace(q.Detail))
            {
                result.HasDetail = true;
                int detailHeight = Math.Min(96, Math.Max(18, MeasureWrapped(q.Detail, optionDescFont, inner).Height));
                result.DetailRect = new Rectangle(side, y, inner, detailHeight);
                y += detailHeight + 8;
            }

            foreach (QuestionOption option in q.Options)
            {
                int descHeight = 0;
                if (!string.IsNullOrWhiteSpace(option.Description))
                    descHeight = Math.Min(52, MeasureWrapped(option.Description, optionDescFont, inner - 58).Height);
                int optionHeight = 10 + 22 + (descHeight > 0 ? descHeight + 2 : 0) + 10;
                Rectangle rect = new Rectangle(side, y, inner, optionHeight);
                result.OptionRects.Add(rect);
                y += optionHeight + 7;
            }

            y += 3;
            if (q.AllowCustom)
            {
                result.HasInput = true;
                result.InputLabelRect = new Rectangle(side, y, inner, 18);
                y += 22;
                result.InputOuterRect = new Rectangle(side, y, inner, 34);
                result.InputBoxRect = new Rectangle(side + 10, y + 6, inner - 20, 22);
                y += 34 + 14;
            }

            result.SubmitRect = new Rectangle(width - side - 84, y, 84, 32);
            if (q.AllowSkip)
            {
                result.HasSkip = true;
                result.SkipRect = new Rectangle(result.SubmitRect.X - 8 - 64, y, 64, 32);
            }
            y += 32 + 20;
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

        private bool CanSubmit()
        {
            if (uiQuestion == null || submitting) return false;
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

        private void TryInterrupt()
        {
            if (!uiCanInterrupt) return;
            if ((DateTime.UtcNow - lastInterruptAt).TotalMilliseconds < 700) return;
            lastInterruptAt = DateTime.UtcNow;
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["action"] = "interrupt";
            PostAction(payload);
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
                    using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                    using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                    {
                        Dictionary<string, object> result = serializer.Deserialize<Dictionary<string, object>>(reader.ReadToEnd());
                        succeeded = result != null && result.ContainsKey("ok") && Convert.ToBoolean(result["ok"]);
                    }
                }
                catch { }
                try
                {
                    if (!IsDisposed && IsHandleCreated) BeginInvoke(new Action(delegate
                    {
                        if (string.Equals(Convert.ToString(payload["action"]), "answer"))
                        {
                            if (!succeeded) { submitting = false; Invalidate(); }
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

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            bool hot = HitInteractive(e.Location);
            if (Cursor != (hot ? Cursors.Hand : Cursors.Default)) Cursor = hot ? Cursors.Hand : Cursors.Default;
            bool overInterrupt = HitStatus(e.Location);
            if (overInterrupt != hoverInterrupt) { hoverInterrupt = overInterrupt; Invalidate(); }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            Cursor = Cursors.Default;
            if (hoverInterrupt) { hoverInterrupt = false; Invalidate(); }
        }

        private bool HitInteractive(Point point)
        {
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
            if (e.Button != MouseButtons.Left) return;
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
                    g.DrawString(body, textFont, bodyBrush, new RectangleF(94, y0 + 38, Width - 200, 46), sf);
                }
            }
            if (!partialActive) DrawTurnStatus(g, status, Width - 46, y0 + 47, uiCanInterrupt, hoverInterrupt);
            if (uiQuestion != null && layout != null) DrawQuestion(g, uiQuestion, layout);
            else if (aiLayout != null) DrawAiBubble(g, aiLayout);
        }

        private void DrawQuestion(Graphics g, QuestionView q, QuestionLayout l)
        {
            using (Pen divider = new Pen(Color.FromArgb(222, 233, 248), 1f))
                g.DrawLine(divider, 22, TopGap + BarHeight, Width - 22, TopGap + BarHeight);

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
                using (GraphicsPath inputPath = RoundedRect(l.InputOuterRect, 10))
                using (SolidBrush inputFill = new SolidBrush(Color.FromArgb(245, 249, 255)))
                using (Pen inputBorder = new Pen(Color.FromArgb(207, 223, 244), 1f))
                {
                    g.FillPath(inputFill, inputPath);
                    g.DrawPath(inputBorder, inputPath);
                }
            }

            bool enabled = CanSubmit();
            using (GraphicsPath buttonPath = RoundedRect(l.SubmitRect, 10))
            using (SolidBrush buttonFill = new SolidBrush(enabled ? Color.FromArgb(47, 111, 237) : Color.FromArgb(183, 196, 216)))
            {
                g.FillPath(buttonFill, buttonPath);
                TextRenderer.DrawText(g, q.SubmitLabel.Length > 0 ? q.SubmitLabel : "提交", buttonFont, l.SubmitRect, Color.White,
                    TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
            }
            if (q.AllowSkip)
            {
                using (GraphicsPath buttonPath = RoundedRect(l.SkipRect, 10))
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
            using (GraphicsPath path = RoundedRect(rect, 12))
            using (SolidBrush fill = new SolidBrush(isSelected ? Color.FromArgb(232, 243, 255) : Color.FromArgb(247, 250, 255)))
            using (Pen border = new Pen(isSelected ? Color.FromArgb(82, 143, 239) : Color.FromArgb(215, 227, 244), 1f))
            {
                g.FillPath(fill, path);
                g.DrawPath(border, path);
            }
            Rectangle marker = new Rectangle(rect.X + 15, rect.Y + 11, 18, 18);
            if (isSelected)
            {
                using (SolidBrush fill = new SolidBrush(Color.FromArgb(47, 111, 237)))
                    g.FillEllipse(fill, marker);
                using (Pen check = new Pen(Color.White, 2.0f))
                {
                    check.StartCap = LineCap.Round;
                    check.EndCap = LineCap.Round;
                    float mx = marker.X + marker.Width / 2f;
                    float my = marker.Y + marker.Height / 2f;
                    g.DrawLines(check, new PointF[] {
                        new PointF(mx - 4f, my), new PointF(mx - 1f, my + 3f), new PointF(mx + 4f, my - 3.5f)
                    });
                }
            }
            else
            {
                using (SolidBrush fill = new SolidBrush(Color.White))
                    g.FillEllipse(fill, marker);
                using (Pen border = new Pen(Color.FromArgb(172, 191, 217), 1.3f))
                    g.DrawEllipse(border, marker);
            }

            int textX = rect.X + 43;
            int textWidth = rect.Width - 57;
            Rectangle labelRect = new Rectangle(textX, rect.Y + 7, textWidth, 24);
            TextRenderer.DrawText(g, option.Label, optionFont, labelRect, Color.FromArgb(25, 37, 57),
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis);
            if (!string.IsNullOrWhiteSpace(option.Description))
            {
                int descY = rect.Y + 30;
                Rectangle descRect = new Rectangle(textX, descY, textWidth, rect.Bottom - descY - 4);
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

        private void DrawWhale(Graphics g, float x, float y)
        {
            if (WhaleLogo == null) return;
            InterpolationMode previousMode = g.InterpolationMode;
            PixelOffsetMode previousOffset = g.PixelOffsetMode;
            try
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.DrawImage(WhaleLogo, new RectangleF(x, y, 50f, 50f));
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
