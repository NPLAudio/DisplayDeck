// Moves the pointer for the web page's remote mouse. `mouse serve` stays running and reads one command per line from
// standard input, so a drag does not start a process for every step:
//   m <dx> <dy>                       move by this many pixels (Windows applies its usual pointer speed)
//   b <left|right|middle> <down|up|click>
//   w <vertical> <horizontal>         scroll; 120 is one notch, positive is up / right
// Closing the input releases any button still held and ends the program.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;

namespace DisplayDeck.Ctl
{
    public struct MouseStep
    {
        public uint Flags;
        public int Dx;
        public int Dy;
        public int Data;
    }

    public static class Mouse
    {
        public const uint Move = 0x0001, LeftDown = 0x0002, LeftUp = 0x0004, RightDown = 0x0008, RightUp = 0x0010,
            MiddleDown = 0x0020, MiddleUp = 0x0040, Wheel = 0x0800, HorizontalWheel = 0x1000;

        const int MaxMove = 4000;
        const int MaxScroll = 1200;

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

        // INPUT is a type tag followed by a union; the mouse member is the largest, so it describes the whole union.
        [StructLayout(LayoutKind.Sequential)]
        struct Input
        {
            public uint type;
            public MouseInput mi;
        }

        [DllImport("user32.dll", SetLastError = true)]
        static extern uint SendInput(uint count, Input[] inputs, int size);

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

        /// <summary>Turns one command line into the input steps it stands for. Anything else gives an empty list.</summary>
        public static List<MouseStep> Parse(string line)
        {
            List<MouseStep> steps = new List<MouseStep>();
            string[] p = (line ?? "").Trim().Split(new char[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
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
            return steps;
        }

        static void Send(MouseStep s)
        {
            Input[] i = new Input[1];
            i[0].type = 0; // INPUT_MOUSE
            i[0].mi.dx = s.Dx;
            i[0].mi.dy = s.Dy;
            i[0].mi.mouseData = s.Data;
            i[0].mi.dwFlags = s.Flags;
            SendInput(1, i, Marshal.SizeOf(typeof(Input))); // refused while an administrator window or the lock screen is in front
        }

        public static void Serve(TextReader input)
        {
            uint held = 0; // the "up" flags still owed
            try
            {
                string line;
                while ((line = input.ReadLine()) != null)
                {
                    foreach (MouseStep s in Parse(line))
                    {
                        Send(s);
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
                    if ((held & up) != 0) Send(Step(up, 0, 0, 0));
            }
        }
    }
}
