<p align="center">
  <img src="native/spendwise-windows/winres/spendwise.png" width="78" alt="省钱skill 的购物袋图标">
</p>

# 省钱skill · SpendWise

**下单前，让省钱skill 看一眼。** 发一张商品图、一条公开链接，或贴一段客服回复。先看这单值不值得买，再看哪个价格你真能拿到。

[免安装发图试用](https://github.com/TyphonTYPHOEUS/spendwise/releases/latest/download/spendwise-try.zip) · [下载完整技能包](https://github.com/TyphonTYPHOEUS/spendwise/releases/latest/download/spendwise.zip) · [复制体验文本](examples/quickstart.txt) · [版本与校验文件](https://github.com/TyphonTYPHOEUS/spendwise/releases/latest)

## 标价 999 元，为什么要付 1,597 元？

试着把下面两张图发给支持看图的 AI，问一句“我只买一台全新 K27 Pro 标准版，要官方保修三年，没会员。哪家划算？”

| 甲店 · 先看选中型号 | 乙店 · 再看起购数量 |
| --- | --- |
| [![甲店示例。基础版 999 元起，已选 K27 Pro 价格 1,579 元，运费 18 元](examples/store-a.png)](examples/store-a.png) | [![乙店示例。每台 1,449 元包邮，但两台起购](examples/store-b.png)](examples/store-b.png) |

**先选甲店。** 999 元只限基础版，选中的 Pro 是 1,579 元，加 18 元运费，合计 **1,597 元**。会员才能减的 80 元不能扣。乙店 1,449 元的价格需要买两台。

给乙店的追问可以直接复制。

> 我只买一台全新 K27 Pro 标准版，不用会员，含运费一共多少钱？单买也有官方三年保修吗？

在同一对话贴回店家的新回复，看看结论会不会变。

| 店家怎么回 | 还换店吗 |
| --- | --- |
| 单买 1,579 元包邮，只保一年 | 继续选甲店。乙店的保修不满足要求。 |
| 官方三年保修，1,590 元包邮，其他条件相同 | 可以选乙店，同等条件少付 7 元。 |

## 凑 15 元换大券，会更省吗？

<a href="examples/cart.png"><img src="examples/cart.png" width="535" alt="购物车示例。勾选两种商品，原单应付 183 元，凑单后运费变化，新券替换原券"></a>

**不用凑。** 便签纸的 41.20 元是整行小计，未勾选的保温杯不计入。新券会替换原券，运费也会上涨。

| 方案 | 商品小计 | 运费 | 订单券 | 应付 |
| --- | ---: | ---: | ---: | ---: |
| 只买勾选项 | 72.90 × 2 + 41.20 = 187 元 | 6 元 | −10 元 | **183 元** |
| 加一件凑单 | 187 + 15 = 202 元 | 13 元 | −30 元 | **185 元** |

凑单多付 **2 元**。在仓库根目录运行下面的命令可以复算。脚本只读[从图中整理出的金额和数量](examples/cart.json)，不联网。

```sh
node skills/spendwise/scripts/cart.mjs < examples/cart.json
```

> 三张图是为测试制作的虚构商品界面。上面的判断来自读图试用与金额复算，展示怎样核对报价。它们不代表真实店铺、实时价格或实际成交。可按[完整样题](examples/start.txt)自行复测。

## 怎样开始

**只想试一试**　把[体验文本](examples/quickstart.txt)复制到常用 AI，再附商品图或报价。也可以先下载[发图试用包](https://github.com/TyphonTYPHOEUS/spendwise/releases/latest/download/spendwise-try.zip)，解压后看“00-先看这里”。这一版只用你提供的资料，无须安装程序或申请海纳 Key。

**使用完整技能**　下载[完整包](https://github.com/TyphonTYPHOEUS/spendwise/releases/latest/download/spendwise.zip)，按客户端支持的方式导入。使用 Codex 时也可以直接把下面这句话发给助手。

> 请从 GitHub 仓库 TyphonTYPHOEUS/spendwise 的 skills/spendwise 目录安装省钱skill，安装后只做离线检查，不调用海纳。

试着直接说“这个价能冲吗”“这两款选哪个”“帮我找同款更低价”。如果客户端没有自动识别，补一句“用省钱skill”。看图和技能匹配取决于你使用的 AI 客户端。

| 我想做什么 | 需要什么 |
| --- | --- |
| 看报价、比截图、问客服、看新回复 | 文字或读图能力。只需一份报价也能开始。 |
| 复算购物车 | 可按图文计算，复杂整单可用 Node.js 18 以上在本机[复算](skills/spendwise/references/review.md)。 |
| 查京东、淘宝、天猫的同款 | [逐页核价](skills/spendwise/references/verify.md)使用 Node.js 18 以上和已连接的 Ego Lite。仅比较实际核到的选项与价格。 |
| 增加商品与优惠线索 | 自选[什么值得买海纳](skills/spendwise/references/haina.md)，个人账号按授权查询，可能产生费用。 |
| 在 Windows 上单独查海纳 | Windows 10／11 x64 可下载 [SpendWise.exe](https://github.com/TyphonTYPHOEUS/spendwise/releases/latest/download/SpendWise.exe)，无须安装 Python。程序未签名，请先核对[源码与校验值](native/spendwise-windows/README.md)，保留系统安全防护。 |

## 使用边界

- 发图前遮住姓名、地址、电话和订单号。不要把密码、验证码或 API Key 发到对话里。
- 技能不向作者回传购物记录。你选择的 AI 客户端、访问的购物网站和主动启用的外部服务仍会处理相应请求。
- 登录或验证码由你自己处理。技能不替你联系店家、领券、加购、下单或支付。
- 页面价可能随地区、时间、账号资格变化。付款前再核对型号、运费、售后和结算金额。

[技能指令](skills/spendwise/SKILL.md) · [复现测试和构建](DEVELOPING.md) · [MIT 许可证](LICENSE) · [Go 许可声明](native/spendwise-windows/LICENSE-Go.txt)
