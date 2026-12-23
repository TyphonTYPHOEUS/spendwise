# 省钱skill · Windows 便携版

普通用户直接获取 [SpendWise.exe](../../skills/spendwise/SpendWise.exe)。在 GitHub 文件页点击下载原始文件。Windows 10／11 x64 双击使用，不需安装运行环境。第一次在本机隐藏输入框保存个人海纳 API Key。操作说明见[海纳接入指南](../../skills/spendwise/references/haina.md)。

## 文件核对

v0.7.1 的 `SpendWise.exe` 大小为 7,244,800 字节，SHA-256 为

```text
b445d1bd8980e9a8bb01b60314a76f0ee9bca6bb0f8e7694796e278429699476
```

可在文件所在目录用 PowerShell 执行 `Get-FileHash -Algorithm SHA256 .\SpendWise.exe` 核对。哈希只用于检查文件是否与所选版本一致。试用版未签名，若来源不明、校验不符或电脑策略禁止运行，请停止，保留系统防护。

## 构建

Windows 程序只依赖 Go 标准库和 Windows 系统接口。图标、清单和版本信息在构建时由 [go-winres](https://github.com/tc-hib/go-winres) v0.3.3 生成。构建工具不随程序启动。Go 许可声明随[源码](LICENSE-Go.txt)提供，也可在程序的「关于」查看。

从本目录执行下列命令。本次构建使用 Go 1.27.5 和默认的 GOAMD64 v1。首次生成资源需下载校验过的 Go 模块。发布时须同步更新 `app.go` 和 `winres/winres.json` 中的版本号。

```sh
go generate .
go test ./...
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go vet ./...
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -buildvcs=false -ldflags="-H=windowsgui -s -w -buildid=" -o SpendWise.exe .
```

在 Windows x64 开发机上运行 `go generate .` 与 `go test ./...` 可以使用本机凭据管理器和图形会话执行系统测试。跨平台可用 `CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go test -c -o offline.test.exe .` 生成独立测试程序。测试程序只存取随机名称的临时凭据，子进程核对后清理，不读取个人 Key，不连接海纳。请勿将测试程序放入发行包。

## 验收记录

v0.7.1 已用 Go 1.27.5 运行本机单元测试和 Windows 目标静态检查，交叉编译出 x64 程序。以下是 Windows 端的复测步骤，请使用独立测试账户和合成数据。

- 在干净的测试账户中直接运行发行程序，核对首次弹窗的掩码、保存、关闭后重开及命令输出。重复设置不再索要 Key。
- 在两种查询的确认框分别取消，确认焦点默认停在「暂不查询」。更换时先取消再确认。移除时先保留再确认移除，重新检查得到 `no_key`。
- 在单独的模拟版本中替换网络传输层和凭据来源，检查商品候选、条件优惠、来源与链接的呈现。模拟版本不随包分发。

尚未在真实 Windows 系统验证下载后的信任提示、原生凭据策略或实际联网查价。正式分发前建议在目标设备复测，并用受信任的代码签名证书签名。签名后需重新计算哈希。
