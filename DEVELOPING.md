# 验证省钱skill

在仓库根目录执行。测试使用虚构商品、模拟网页和合成凭据，不会消费海纳账号额度。

## 复算截图

```sh
node skills/spendwise/scripts/cart.mjs < examples/cart.json
```

PowerShell 可以使用以下管道。

```powershell
Get-Content -Raw -Encoding UTF8 examples/cart.json | node skills/spendwise/scripts/cart.mjs
```

预期 `current.total` 为 `183.00`，`alternative.total` 为 `185.00`，`alternativeMinusCurrent` 为 `2.00`。正数表示凑单后要多付。脚本负责复算，勾选项、数量、券门槛和资格需要根据原图或店家回复核对。将新运费改为 `null` 可以查看缺少证据时的行为。

## 离线验证闲鱼核价

用一条虚构报价复算截图中的公开字段。下面的脚本不读取图片，不连接闲鱼。助手负责先看清型号、价格、成色和交付条件。

```sh
echo '{"model":"M8 Pro","details":"M8 Pro 仅拆封 配件齐全 在保 无票","price":"879","shipping":"运费 15 元","newTotal":"899"}' | node skills/spendwise/scripts/goofish.mjs
```

应返回 `projectedTotal` 为 `894.00`、`belowNew` 为 `5.00`。将运费换成“到付”或“仅自提”后，两个字段都应缺省。将标价改成 899 元且运费仍为 15 元，`belowNew` 应为 `-15.00`。更多检验见[闲鱼离线测试](tests/test_goofish.mjs)。

## 验证浏览器选择

客户端有已授权的浏览器工具时，可以直接照[核价指南](skills/spendwise/references/verify.md)核对商品页。以下可选命令只做本机检测和生成入口，不启动浏览器，不访问商品网站。

```sh
node skills/spendwise/scripts/compare.mjs --browsers
node skills/spendwise/scripts/compare.mjs --browser host --brand 示例 --model "M8 Pro" --sites jd,taobao,tmall,goofish
```

第一条输出脚本能在常用安装位置找到的 `installed` 和默认选择 `automatic`。第二条应返回 `host_required` 和三组入口，淘宝与天猫共用搜索。得到入口后仍需核实商品页。两条命令都不需要 Ego Lite。

### 把已有浏览器交给核价脚本

如果客户端已能提供 Playwright 兼容的专用空白标签页，可直接传入。下面示例会访问获准的商品页。接入时替换虚构型号，按买家要求限定平台。脚本不安装 Playwright，也不读取浏览器个人资料。

```js
import { compareOnPage } from './skills/spendwise/scripts/compare.mjs'

export async function checkPrice(taskPage) {
  const args = ['--model', 'M8 Pro', '--sites', 'jd', '--limit', '1']
  return await compareOnPage(taskPage, args)
}
```

页面须支持 `url()`、`goto(url, options)` 和 `evaluate(fn, arg)`，建议同时支持 `isClosed()`、`on()` 和 `off()`。调用方负责控制权、权限弹窗与任务页生命周期。不要传买家日常使用的标签页。默认返回 `manual` 时先交还买家，确认处理完才在原页用原参数加 `--resume` 和返回的 `--pending` 继续。也可传第三个参数 `{ onPause }`，让回调等待买家确认，只有明确同意才返回 `true`。未授权时不要传自动确认回调。

### 客户端没有浏览器工具时

本机脚本模式默认 `--browser auto`，从已安装的 Chrome、Edge、Chromium、Brave 中选择，能识别系统默认浏览器时优先使用。可明确传 `--browser edge` 等名称，缺少该浏览器会返回 `unavailable`。仅 `--browser ego` 会调用已配置的 Ego Lite。指定浏览器不可用时，不擅自启动其他浏览器。

本机临时窗口使用独立的临时目录和进程管道。无需打开调试端口或指定个人资料目录。出现登录提示时，交互终端需等买家自行处理并明确同意，再在原进程输入 `continue`。输入 `stop` 可结束。没有交互终端时，`manual` 和 `window_closed` 表示临时会话已结束。不要重新启动进程试图恢复这个窗口。

## 运行测试

在 macOS 或 Linux 下使用 Node.js 18 以上与 Python 3.9 以上。

```sh
node --test tests/*.mjs
python3 -I -B -m unittest discover -s tests
```

Node.js 测试覆盖商品规格、链接只读识别、[已有浏览器接入](tests/test_browser.mjs)、[本机选择与交接](tests/test_local.mjs)、报价分类、闲鱼独立分组、成色与售后信息、运费和整单计算。Python 测试覆盖请求构造、错误处理和本机凭据路径。平台相关测试在符合条件时会创建独立的临时凭据并清理。Windows 原生凭据测试需要 Windows，Mac 钥匙串测试需要 macOS 和 Swift。

[Windows 客户端源码和构建方法](native/spendwise-windows/README.md)包含程序哈希与校验方法。客户端使用 Go 标准库，相关声明见 [Go 许可证](native/spendwise-windows/LICENSE-Go.txt)。

## 反馈问题

请用虚构型号和金额给出复现步骤、预期结果与实际结果。提交前去掉账号、个人信息、订单、密钥、登录状态、私人链接和真实购物记录。
