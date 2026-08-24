using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

namespace CodexReset
{
    internal static class IconBuilder
    {
        private static Bitmap DrawIcon(int size)
        {
            var bitmap = new Bitmap(size, size, PixelFormat.Format32bppArgb);
            using (var graphics = Graphics.FromImage(bitmap))
            {
                graphics.SmoothingMode = SmoothingMode.AntiAlias;
                graphics.Clear(Color.Transparent);
                var inset = Math.Max(1f, size * 0.035f);
                var radius = size * 0.22f;
                using (var shape = RoundedRectangle(inset, inset, size - inset * 2, size - inset * 2, radius))
                using (var fill = new SolidBrush(Color.FromArgb(255, 23, 23, 23)))
                using (var border = new Pen(Color.FromArgb(255, 74, 74, 74), Math.Max(1f, size * 0.025f)))
                {
                    graphics.FillPath(fill, shape);
                    graphics.DrawPath(border, shape);
                }

                var stroke = Math.Max(1.3f, size * 0.055f);
                using (var arc = new Pen(Color.FromArgb(255, 205, 205, 205), stroke))
                using (var needle = new Pen(Color.FromArgb(255, 235, 235, 235), stroke))
                using (var hub = new SolidBrush(Color.FromArgb(255, 235, 235, 235)))
                using (var status = new SolidBrush(Color.FromArgb(255, 79, 201, 154)))
                {
                    arc.StartCap = LineCap.Round;
                    arc.EndCap = LineCap.Round;
                    needle.StartCap = LineCap.Round;
                    needle.EndCap = LineCap.Round;
                    var dial = new RectangleF(size * 0.22f, size * 0.24f, size * 0.56f, size * 0.56f);
                    graphics.DrawArc(arc, dial, 145f, 250f);
                    var center = new PointF(size * 0.50f, size * 0.55f);
                    graphics.DrawLine(needle, center, new PointF(size * 0.68f, size * 0.37f));
                    var hubSize = Math.Max(2f, size * 0.075f);
                    graphics.FillEllipse(hub, center.X - hubSize / 2, center.Y - hubSize / 2, hubSize, hubSize);
                    var dotSize = Math.Max(2f, size * 0.075f);
                    graphics.FillEllipse(status, size * 0.72f, size * 0.69f, dotSize, dotSize);
                }
            }
            return bitmap;
        }

        private static GraphicsPath RoundedRectangle(float x, float y, float width, float height, float radius)
        {
            var path = new GraphicsPath();
            var diameter = radius * 2;
            path.AddArc(x, y, diameter, diameter, 180, 90);
            path.AddArc(x + width - diameter, y, diameter, diameter, 270, 90);
            path.AddArc(x + width - diameter, y + height - diameter, diameter, diameter, 0, 90);
            path.AddArc(x, y + height - diameter, diameter, diameter, 90, 90);
            path.CloseFigure();
            return path;
        }

        private static int Main(string[] args)
        {
            if (args.Length != 1) return 2;
            var sizes = new[] { 16, 24, 32, 48, 64, 128, 256 };
            var images = new List<byte[]>();
            foreach (var size in sizes)
            {
                using (var bitmap = DrawIcon(size))
                using (var stream = new MemoryStream())
                {
                    bitmap.Save(stream, ImageFormat.Png);
                    images.Add(stream.ToArray());
                }
            }

            using (var output = File.Create(args[0]))
            using (var writer = new BinaryWriter(output))
            {
                writer.Write((ushort)0);
                writer.Write((ushort)1);
                writer.Write((ushort)sizes.Length);
                var offset = 6 + sizes.Length * 16;
                for (var index = 0; index < sizes.Length; index += 1)
                {
                    writer.Write((byte)(sizes[index] == 256 ? 0 : sizes[index]));
                    writer.Write((byte)(sizes[index] == 256 ? 0 : sizes[index]));
                    writer.Write((byte)0);
                    writer.Write((byte)0);
                    writer.Write((ushort)1);
                    writer.Write((ushort)32);
                    writer.Write(images[index].Length);
                    writer.Write(offset);
                    offset += images[index].Length;
                }
                foreach (var image in images) writer.Write(image);
            }
            return 0;
        }
    }
}
