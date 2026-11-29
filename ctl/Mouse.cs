// The web page's remote mouse and keyboard. `mouse serve` stays running and reads one command per line from standard
// input, so a drag or a burst of typing does not start a process for every step:
//   m <dx> <dy>                       move by this many pixels (Windows applies its usual pointer speed)
//   b <left|right|middle> <down|up|click>
//   w <vertical> <horizontal>         scroll; 120 is one notch, positive is up / right
//   k <key> <ctrl,alt,shift,win|->    press one named key, with the listed modifiers held around it
//   t <base64 of UTF-8 text>          type text, whatever the PC's keyboard layout
// Closing the input releases any mouse button still held and ends the program. Keys are never left held: a press and
// its release are sent together.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace DisplayDeck.Ctl
{
    public struct MouseStep
    {
        public uint Flags;
        public int Dx;
        public int Dy;
        public int Data;
        public bool Keyboard; // when true, Flags are keyboard flags and Key / Scan are used
        public ushort Key;
        public ushort Scan;
    }

    public static class Mouse
    {
        public const uint Move = 0x0001, LeftDown = 0x0002, LeftUp = 0x0004, RightDown = 0x0008, RightUp = 0x0010,
            MiddleDown = 0x0020, MiddleUp = 0x0040, Wheel = 0x0800, HorizontalWheel = 0x1000;
        public const uint ExtendedKey = 0x0001, KeyUp = 0x0002, Unicode = 0x0004;

        const int MaxMove = 4000;
        const int MaxScroll = 1200;
        const int MaxText = 500;

        [StructLayout(LayoutKind.Sequential)]
        struct MouseInput
        {
            public int dx;
            public int dy;
            public int mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct KeyInput
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        // INPUT is a type tag followed by a union. The helper is built for x64, where the union starts at byte 8.
        [StructLayout(LayoutKind.Explicit)]
        struct Input
        {
            [FieldOffset(0)] public uint type;
            [FieldOffset(8)] public MouseInput mi;
            [FieldOffset(8)] public KeyInput ki;
        }

        [DllImport("user32.dll", SetLastError = true)]
        static extern uint SendInput(uint count, Input[] inputs, int size);

        [DllImport("user32.dll")]
        static extern uint MapVirtualKey(uint code, uint mapType);

        static bool Int(string s, int limit, out int v)
        {
            if (!int.TryParse(s, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out v)) return false;
            v = Math.Max(-limit, Math.Min(limit, v));
            return true;
        }

        static MouseStep Step(uint flags, int dx, int dy, int data)
        {
            MouseStep s = new MouseStep();
            s.Flags = flags; s.Dx = dx; s.Dy = dy; s.Data = data;
            return s;
        }

        static MouseStep KeyStep(ushort vk, ushort scan, uint flags)
        {
            MouseStep s = new MouseStep();
            s.Keyboard = true; s.Key = vk; s.Scan = scan; s.Flags = flags;
            return s;
        }

        /// <summary>The Windows key code for a key name the page may send, and whether it is an "extended" key.</summary>
        public static bool KeyCode(string name, out ushort vk, out bool extended)
        {
            vk = 0; extended = false;
            if (string.IsNullOrEmpty(name)) return false;
            if (name.Length == 1 && ((name[0] >= 'A' && name[0] <= 'Z') || (name[0] >= '0' && name[0] <= '9'))) { vk = name[0]; return true; }
            int n;
            if (name.Length > 1 && name[0] == 'F' && int.TryParse(name.Substring(1), NumberStyles.None, CultureInfo.InvariantCulture, out n) && n >= 1 && n <= 24)
            {
                vk = (ushort)(0x70 + n - 1); return true;
            }
            switch (name)
            {
                case "Enter": vk = 0x0D; break;
                case "Backspace": vk = 0x08; break;
                case "Tab": vk = 0x09; break;
                case "Escape": vk = 0x1B; break;
                case "Space": vk = 0x20; break;
                case "CapsLock": vk = 0x14; break;
                case "Delete": vk = 0x2E; extended = true; break;
                case "Insert": vk = 0x2D; extended = true; break;
                case "Home": vk = 0x24; extended = true; break;
                case "End": vk = 0x23; extended = true; break;
                case "PageUp": vk = 0x21; extended = true; break;
                case "PageDown": vk = 0x22; extended = true; break;
                case "Left": vk = 0x25; extended = true; break;
                case "Up": vk = 0x26; extended = true; break;
                case "Right": vk = 0x27; extended = true; break;
                case "Down": vk = 0x28; extended = true; break;
                case "PrintScreen": vk = 0x2C; extended = true; break;
                case "Win": vk = 0x5B; extended = true; break;
                case "Menu": vk = 0x5D; extended = true; break;
                case "VolumeMute": vk = 0xAD; extended = true; break;
                case "VolumeDown": vk = 0xAE; extended = true; break;
                case "VolumeUp": vk = 0xAF; extended = true; break;
                case "MediaNext": vk = 0xB0; extended = true; break;
                case "MediaPrevious": vk = 0xB1; extended = true; break;
                case "MediaPlayPause": vk = 0xB3; extended = true; break;
                default: return false;
            }
            return true;
        }

        static void AddKeys(List<MouseStep> steps, string key, string modifiers)
        {
            ushort vk; bool ext;
            if (!KeyCode(key, out vk, out ext)) return;
            List<ushort> held = new List<ushort>();
            if (modifiers != "-")
            {
                foreach (string m in modifiers.Split(','))
                {
                    if (m == "ctrl") held.Add(0x11);
                    else if (m == "alt") held.Add(0x12);
                    else if (m == "shift") held.Add(0x10);
                    else if (m == "win") held.Add(0x5B);
                    else return; // an unknown modifier: do nothing rather than press the key without it
                }
            }
            foreach (ushort m in held) steps.Add(KeyStep(m, 0, m == 0x5B ? ExtendedKey : 0));
            steps.Add(KeyStep(vk, 0, ext ? ExtendedKey : 0));
            steps.Add(KeyStep(vk, 0, (ext ? ExtendedKey : 0) | KeyUp));
            for (int i = held.Count - 1; i >= 0; i--) steps.Add(KeyStep(held[i], 0, (held[i] == 0x5B ? ExtendedKey : 0) | KeyUp));
        }

        static void AddText(List<MouseStep> steps, string base64)
        {
            string text;
            try { text = Encoding.UTF8.GetString(Convert.FromBase64String(base64)); }
            catch (FormatException) { return; }
            if (text.Length > MaxText * 2) return;
            foreach (char c in text)
            {
                if (c == '\n') AddKeys(steps, "Enter", "-");
                else if (c == '\t') AddKeys(steps, "Tab", "-");
                else if (!char.IsControl(c))
                {
                    steps.Add(KeyStep(0, c, Unicode));
                    steps.Add(KeyStep(0, c, Unicode | KeyUp));
                }
            }
        }

        /// <summary>Turns one command line into the input steps it stands for. Anything else gives an empty list.</summary>
        public static List<MouseStep> Parse(string line)
        {
            List<MouseStep> steps = new List<MouseStep>();
            string[] p = (line ?? "").Trim().Split(new char[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
            if (p.Length == 2 && p[0] == "t") { AddText(steps, p[1]); return steps; }
            if (p.Length != 3) return steps;
            int a, b;
            if (p[0] == "m" && Int(p[1], MaxMove, out a) && Int(p[2], MaxMove, out b))
            {
                if (a != 0 || b != 0) steps.Add(Step(Move, a, b, 0));
            }
            else if (p[0] == "w" && Int(p[1], MaxScroll, out a) && Int(p[2], MaxScroll, out b))
            {
                if (a != 0) steps.Add(Step(Wheel, 0, 0, a));
                if (b != 0) steps.Add(Step(HorizontalWheel, 0, 0, b));
            }
            else if (p[0] == "b")
            {
                uint down, up;
                if (p[1] == "left") { down = LeftDown; up = LeftUp; }
                else if (p[1] == "right") { down = RightDown; up = RightUp; }
                else if (p[1] == "middle") { down = MiddleDown; up = MiddleUp; }
                else return steps;
                if (p[2] == "down" || p[2] == "click") steps.Add(Step(down, 0, 0, 0));
                if (p[2] == "up" || p[2] == "click") steps.Add(Step(up, 0, 0, 0));
            }
            else if (p[0] == "k") AddKeys(steps, p[1], p[2]);
            return steps;
        }

        // One call for the whole list, so nothing typed at the PC can land between a modifier and its key.
        static void Send(List<MouseStep> steps)
        {
            if (steps.Count == 0) return;
            Input[] input = new Input[steps.Count];
            for (int i = 0; i < steps.Count; i++)
            {
                MouseStep s = steps[i];
                if (s.Keyboard)
                {
                    input[i].type = 1; // INPUT_KEYBOARD
                    input[i].ki.wVk = s.Key;
                    input[i].ki.wScan = (s.Flags & Unicode) != 0 ? s.Scan : (ushort)MapVirtualKey(s.Key, 0);
                    input[i].ki.dwFlags = s.Flags;
                }
                else
                {
                    input[i].type = 0; // INPUT_MOUSE
                    input[i].mi.dx = s.Dx;
                    input[i].mi.dy = s.Dy;
                    input[i].mi.mouseData = s.Data;
                    input[i].mi.dwFlags = s.Flags;
                }
            }
            SendInput((uint)input.Length, input, Marshal.SizeOf(typeof(Input))); // refused while an administrator window or the lock screen is in front
        }

        public static void Serve(TextReader input)
        {
            uint held = 0; // the mouse "up" flags still owed
            try
            {
                string line;
                while ((line = input.ReadLine()) != null)
                {
                    List<MouseStep> steps = Parse(line);
                    Send(steps);
                    foreach (MouseStep s in steps)
                    {
                        if (s.Keyboard) continue;
                        if (s.Flags == LeftDown) held |= LeftUp;
                        else if (s.Flags == RightDown) held |= RightUp;
                        else if (s.Flags == MiddleDown) held |= MiddleUp;
                        else held &= ~s.Flags;
                    }
                }
            }
            finally
            {
                foreach (uint up in new uint[] { LeftUp, RightUp, MiddleUp })
                    if ((held & up) != 0) Send(new List<MouseStep>(new MouseStep[] { Step(up, 0, 0, 0) }));
            }
        }
    }
}
