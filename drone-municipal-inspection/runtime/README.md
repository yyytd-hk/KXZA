# 本地运行时

一键启动优先使用本目录中的 `node.exe`，确保项目运行不依赖源码目录外的 Node 安装。

如果该文件不存在，请将 Node.js 24 的 `node.exe` 复制到本目录。项目代码、数据库、缓存、上传文件和浏览器测试数据均不得写入源码根目录之外。

```powershell
Copy-Item -LiteralPath "<你的-node.exe路径>" -Destination ".\runtime\node.exe"
```

`node.exe` 体积较大且属于本机运行环境，不提交到 GitHub。
