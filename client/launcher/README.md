# Chat for World 启动器

`chat-for-world-launcher.exe` 用于后台启动桌面客户端：

> 可选的 Windows 后台启动器封装源码；日常桌面端安装与自动更新请优先使用 GitHub Releases 官方构建产物。

- 只允许一个启动器实例运行；
- 以 `--background` 启动已完成首启配置的客户端；
- 主程序异常退出时自动重启；从托盘菜单选择“退出并下线”时正常结束。

启动器可放在便携版 exe 旁边，也会自动查找默认安装目录：
`%LOCALAPPDATA%\Programs\Chat for World\Chat for World.exe`。

首次使用仍建议直接打开主程序完成向导，之后再把启动器的快捷方式放进 Windows 的“启动”文件夹。
