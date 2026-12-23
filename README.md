<p align="center">
  <img src="native/spendwise-windows/winres/spendwise.png" width="78" alt="省钱skill 的购物袋图标">
</p>

# 省钱skill SpendWise

**下单前，让省钱skill 看一眼。** 发一张商品图、一条公开链接，或贴一段客服回复。先看这单值不值得买，再看哪个价格你真能拿到。

[免安装发图试用](https://github.com/TyphonTYPHOEUS/spendwise/releases/latest/download/spendwise-try.zip) · [下载完整技能包](https://github.com/TyphonTYPHOEUS/spendwise/releases/latest/download/spendwise.zip) · [复制体验文本](examples/quickstart.txt) · [版本与校验文件](https://github.com/TyphonTYPHOEUS/spendwise/releases/latest)

**v0.9.0 优先用你已有的浏览器。** AI 客户端能读取商品页时，就能直接帮你核价，无须安装 Ego Lite。试着说“这台还有更低价吗？[闲鱼](skills/spendwise/references/goofish.md)也帮我看看”。

## 实测 · 天猫卖 2,149 元的显示器，别家多少钱？

2026 年 12 月 22 日，核对淘宝、天猫和京东的商品页。下面是当时的报价，未下单。

> 我想买一台 AOC U27U3XD，全新标配。能找到更低的价格吗？

**同款在淘宝标价 2,088 元，比天猫旗舰店低 61 元。** [京东官方旗舰店标价 2,099 元](examples/aoc-u27u3xd/README.md#京东两家店)，只比淘宝贵 11 元。下单前，值得先问清两家能否开票、厂家保修多久。

**天猫**　左边的 AOC 旗舰店列出了 `U27U3XD`，优惠后 **2,149 元**。[核对所选规格和两项立减](examples/aoc-u27u3xd/README.md#天猫旗舰店)

<a href="examples/aoc-u27u3xd/tmall-search.png"><img src="examples/aoc-u27u3xd/tmall-search.png" width="630" alt="天猫搜索结果，左侧 AOC 旗舰店的 U27U3XD 优惠后 2149 元，右侧众翔数码专营店补贴后 2226.5 元"></a>

**淘宝**　在红绿灯数码馆选中同型号，页面显示 **2,088 元**。

<a href="examples/aoc-u27u3xd/taobao-model.png"><img src="examples/aoc-u27u3xd/taobao-model.png" width="432" alt="淘宝选中 AOC U27U3XD，4K、Type-C 90W、288Hz"></a><br>
<a href="examples/aoc-u27u3xd/taobao-price.png"><img src="examples/aoc-u27u3xd/taobao-price.png" width="177" alt="上述淘宝规格标价 2088 元"></a>

**京东**　自营页的 **1,998.90 元** 要看补贴资格。图里写着“补贴领后价”，222.10 元已经减过了。

<a href="examples/aoc-u27u3xd/jd-subsidy.png"><img src="examples/aoc-u27u3xd/jd-subsidy.png" width="370" alt="京东自营显示 1998.9 元补贴领后价，政府补贴领后减 222.1 元"></a>

### 还有个 1,799 元的选项，为什么没选？

橙框选中的是 **U27U3D**，少了一个 **X**，标着 4K 60 Hz。要买的 **U27U3XD** 在右边，当时无法选择。

<a href="examples/aoc-u27u3xd/taobao-models.png"><img src="examples/aoc-u27u3xd/taobao-models.png" width="560" alt="左边选中 U27U3D 4K 60Hz，右边 U27U3XD 4K 144Hz 双模选项灰显"></a>

[查看全部 15 张实测截图和复算方法](examples/aoc-u27u3xd/README.md) · [优惠页写着 1,175.29 元，为什么也没算进去？](examples/aoc-u27u3xd/README.md#优惠页上的低价)

> 1,799 元来自当时的核价记录，选项截图只展示型号。页面价差不能当作实际节省金额，付款前请核对自己的结算价。

## 闲鱼只便宜 5 元，值得买吗？

假设同一型号、同一容量，新机 899 元包邮，有厂家保修。这是一个**虚构例题**。

| 闲鱼卖家怎么说 | 送到手多少钱 | 还要看什么 |
| --- | --- | --- |
| 仅拆封，879 元，快递 15 元，在保但无票 | 894 元，比新机低 5 元 | 先选新机。购买凭证和保修能否转移还没确认。 |
| 未拆封，869 元，邮费到付 | 暂不确定 | 运费低于 30 元才有价格优势。再核对凭证、验货和退换条件。 |
| 自用，850 元，仅自提 | 只知道挂牌价 | 单列自提，考虑路费、时间和能否当面验货。 |

闲鱼始终与店铺全新报价分开列。未拆封、配件齐全、在保等按卖家声明展示。比价只读公开商品信息，不代发消息、砍价或下单。网页适配处于试用阶段，遇到登录、验证或页面信息不足时，可以改用已遮住个人信息的详情截图。

## 怎样开始

**只想试一试**　把[体验文本](examples/quickstart.txt)复制到常用 AI，再附商品图或报价。也可以先下载[发图试用包](https://github.com/TyphonTYPHOEUS/spendwise/releases/latest/download/spendwise-try.zip)，解压后看“00-先看这里”。这一版只用你提供的资料，无须安装程序或申请海纳 Key。

**使用完整技能**　下载[完整包](https://github.com/TyphonTYPHOEUS/spendwise/releases/latest/download/spendwise.zip)，按客户端支持的方式导入。使用 Codex 时也可以直接把下面这句话发给助手。

> 请从 GitHub 仓库 TyphonTYPHOEUS/spendwise 的 skills/spendwise 目录安装省钱skill，安装后只做离线检查，不调用海纳。

试着直接说“这个价能冲吗”“这两款选哪个”“帮我找同款更低价”。如果客户端没有自动识别，补一句“用省钱skill”。看图和技能匹配取决于你使用的 AI 客户端。

| 我想做什么 | 需要什么 |
| --- | --- |
| 看报价、比截图、问客服、看新回复 | 文字或读图能力。只需一份报价也能开始。 |
| 复算购物车 | 可按图文计算，复杂整单可用 Node.js 18 以上在本机[复算](skills/spendwise/references/review.md)。 |
| 比较京东、淘宝、天猫和闲鱼的同款 | 优先用 AI 客户端已获授权的浏览器[逐页核价](skills/spendwise/references/verify.md)。只比较实际核实的规格和价格。 |
| 增加商品与优惠线索 | 自选[什么值得买海纳](skills/spendwise/references/haina.md)，个人账号按授权查询，可能产生费用。 |
| 在 Windows 上单独查海纳 | Windows 10／11 x64 可下载 [SpendWise.exe](https://github.com/TyphonTYPHOEUS/spendwise/releases/latest/download/SpendWise.exe)，无须安装 Python。程序未签名，请先核对[源码与校验值](native/spendwise-windows/README.md)，保留系统安全防护。 |

### 会用哪个浏览器？

> 用省钱skill 查 AOC U27U3XD，只看京东和天猫，全新标配一台。帮我核对选中的型号和含运费总价。

- **AI 已经能用浏览器**　直接在任务标签页核价，不需要 Node.js。Safari、Firefox 也可以通过支持它们的客户端使用。想指定浏览器，在请求里加一句“只用我的 Safari”即可。
- **AI 能运行本机脚本，但没有连接浏览器**　有 Node.js 18 以上时，会优先用系统默认的受支持浏览器，再从已安装的 Chrome、Edge、Chromium、Brave 中选择。临时窗口不带入日常登录状态，可能需要你自己登录，核价结束后关闭。只有明确指定 Ego Lite 时才用它。
- **没有合适的浏览器或不方便登录**　直接发已遮住个人信息的商品截图或报价。助手会核对看得见的内容，并标明哪些价格还没确认。

## 拿三张虚构样图试一试

下面的商品和购物车专为练习制作。把图片和[体验文本](examples/quickstart.txt)发给能读图的 AI，就可以[对照答案](examples/start.txt)，无需提供自己的订单。

### 标价 999 元，为什么要付 1,597 元？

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

### 凑 15 元换大券，会更省吗？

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

## 使用边界

- 发图前遮住姓名、地址、电话和订单号。不要把密码、验证码或 API Key 发到对话里。
- 技能不向作者回传购物记录。你选择的 AI 客户端、访问的购物网站和主动启用的外部服务仍会处理相应请求。
- 登录或验证码由你自己处理。技能不替你联系店家、领券、加购、下单或支付。
- 页面价可能随地区、时间、账号资格变化。付款前再核对型号、运费、售后和结算金额。

[技能指令](skills/spendwise/SKILL.md) · [复现测试和构建](DEVELOPING.md) · [MIT 许可证](LICENSE) · [Go 许可声明](native/spendwise-windows/LICENSE-Go.txt)
