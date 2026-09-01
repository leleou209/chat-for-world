using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

namespace ChatForWorldLauncher
{
    internal static class Program
    {
        private static readonly string MutexName = "Local\\chat-for-world-launcher";

        private static int Main()
        {
            bool created;
            using (var mutex = new Mutex(true, MutexName, out created))
            {
                if (!created) return 0;

                var executable = FindClientExecutable();
                if (executable == null)
                {
                    Console.Error.WriteLine("找不到 chat for world 主程序，请把启动器放在安装目录或便携版旁边。");
                    return 2;
                }

                while (true)
                {
                    using (var process = Process.Start(new ProcessStartInfo
                    {
                        FileName = executable,
                        Arguments = "--background",
                        WorkingDirectory = Path.GetDirectoryName(executable),
                        UseShellExecute = true
                    }))
                    {
                        if (process == null) return 3;
                        process.WaitForExit();
                        // 主程序从托盘“退出并下线”时正常返回；异常退出则自动拉起一次。
                        if (process.ExitCode == 0) return 0;
                    }
                    Thread.Sleep(2000);
                }
            }
        }

        private static string FindClientExecutable()
        {
            var root = AppDomain.CurrentDomain.BaseDirectory;
            var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            var candidates = new[]
            {
                Path.Combine(root, "chat for world.exe"),
                Path.Combine(root, "chat-for-world-portable-0.1.0.exe"),
                Path.Combine(local, "Programs", "chat for world", "chat for world.exe")
            };
            foreach (var candidate in candidates)
            {
                if (File.Exists(candidate)) return candidate;
            }
            var portable = Directory.GetFiles(root, "chat-for-world-portable-*.exe");
            if (portable.Length > 0) return portable[0];
            return null;
        }
    }
}
