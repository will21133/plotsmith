# Plotsmith：科研绘图和曲线拟合

打开 Excel 文件，或者粘贴一张表，就能得到可以放进论文的图：误差棒、拟合线、毫米尺寸、矢量 PDF。免费，打开网页就能用，也有 Mac、Windows 和 Linux 版。

[**在线使用**](https://will21133.github.io/plotsmith/online/?lang=zh) · [**下载**](https://github.com/will21133/plotsmith/releases/latest) · [数字是怎么核对的](https://will21133.github.io/zh/checks/) · [English](../README.md)

![打开有六组测量数据的 Excel 文件，画散点图，加线性拟合，导出](images/demo-zh.gif)

从头到尾就这几步。名为“标准差”的那一列自动变成了误差棒，图宽 85 毫米，正好是期刊的一栏，字号 8 磅。

做它是因为 Origin 只有 Windows 版，还要花钱；Excel 的图要改很久才能见人；matplotlib 又得为每个小改动写代码。

## 能画什么

散点图、折线图、分组柱状图、直方图、箱线图，以及带误差棒的分组均值图。几张图可以拼成一版，标上 A、B、C。拟合有直线、多项式、指数、幂函数、对数和高斯，都给出标准误差和 R²。

![带线性拟合的散点图](images/scatter-fit.png)

![中文标签的柱状图](images/zh-bar.png)

分组数据可以直接做常用检验（Welch t 检验、配对 t 检验、Mann–Whitney、单因素方差分析加 Tukey、双因素方差分析、重复测量方差分析，以及分组后又测了多次的混合设计方差分析），画出带星号或 p 值的连线，并写好图注里的那句话。结果与 SciPy、statsmodels、pingouin 或 R 软件包 car 至少前六位数字一致。该用哪种检验，仍要你自己判断。

<img src="images/means.png" width="420" alt="四组均值，带数据点、误差棒和星号连线">

**做不了的**：三个或更多因素、三维图、等高线图。打不开 Origin 文件。[LabPlot](https://labplot.org) 免费，二维图的种类更多，也能读一部分 Origin 文件；三维图和等高线图请用 Origin、Python 或 gnuplot。

## 拟合结果可信吗

可以自己核对。美国国家标准与技术研究院（NIST）公布了一批带认证答案的数据集，专门用来检验这件事。用 Plotsmith 拟合其中两个：

| 数据集 | | Plotsmith | NIST |
|---|---|---|---|
| Norris，直线 | 斜率 | 1.002116818020 | 1.00211681802045 |
| | 斜率的标准误差 | 0.000429796848 | 0.000429796848199937 |
| DanWood，幂函数 | 系数 | 0.7688622618 | 0.76886226176 |
| | 指数 | 3.8604055871 | 3.8604055871 |

[测试代码](../tests/fit-nist.test.ts)里有十二个这样的数据集，每次改动都会重跑，其中三个（Thurber、MGH09、BoxBOD）是公认难收敛的。

## 安装

在[下载页](https://github.com/will21133/plotsmith/releases/latest)选文件：M 系列芯片的 Mac 用 `arm64.dmg`，Intel 的 Mac 用 `x86_64.dmg`，Windows 10 / 11 用 `x64-setup.exe`。Linux 有 `.deb`（Ubuntu 22.04 或更新）和 `.AppImage`。

第一次打开时系统会警告，因为我没有买开发者证书。Mac 请到“系统设置 → 隐私与安全性”点“仍要打开”；Windows 点“更多信息 → 仍要运行”。不放心的话，安装包是 [GitHub Actions](https://github.com/will21133/plotsmith/actions) 用这里的代码公开构建的，也可以从源码运行。

不用联网，不用注册。项目就是“文稿/Plotsmith”里的普通文件。只有在你让它检查新版本时才会联网，向 GitHub 问一下版本号，别的什么都不发。

## 让 AI 来画

如果你在用 Claude 这类支持 MCP 的助手，可以直接说“把 hooke.csv 画成散点图，SD 作误差棒，加直线拟合，按单栏导出”。它的每一步你都能在窗口里看到，也能撤销。[怎么连接](ai-assistants.zh-CN.md)。不用 AI 也不影响任何功能。

## 常见问题

**期刊收这种 PDF 吗？** 文字已经转成轮廓，在哪里打开都一样，不会缺字体。如果期刊要位图，就导出 600 或 1200 dpi 的 PNG。

**中文标签、上下标可以吗？** 可以。上下标写成 `H_2O`、`m^2`、`s^{-1}`。

**做完了吗？** 没有，现在是早期版本，上面那几种图能画好。哪里卡住了，欢迎[提 issue](https://github.com/will21133/plotsmith/issues)，中文就行。

<details>
<summary><b>完整功能清单</b></summary>

- **组间比较**：分组均值配标准差、标准误或 95% 置信区间，可显示每个数据点；一个或两个因素（并排画）；Welch、配对、Mann–Whitney、单因素方差分析加 Tukey、双因素方差分析（III 型，各组数量可以不等）、重复测量方差分析和混合设计方差分析（一个组间因素、一个组内因素，各组人数可以不等；都做 Greenhouse–Geisser 校正），宽表或带“对象”列的长表都行，多对比较用 Holm 校正。
- **热图**：把一张表的数值画成颜色，或画相关系数热图（Pearson 或 Spearman，可只画下半边），格子里可以写数字和星号。行和列可以做层次聚类并画出树状图（平均、最远、最近、Ward），也可以按行或按列换成 z 分数。
- **拼版**：几张图放在一版上并编号，各自保持尺寸和字号。
- **图的类型**：散点图、折线图、点线图、柱状图（可分组）、直方图、箱线图、分组均值图；一张图可以放多组数据。
- **误差棒**：纵向和横向，来自任意一列（标准差、标准误、置信区间）；名为 SD、SE、error、标准差的列会自动识别为误差。
- **坐标轴**：线性或对数刻度，自动或手动范围，次刻度、网格线、刻度朝内朝外、开放或封闭边框；标签支持上下标（`m^2`、`s^{-1}`、`H_2O`）。
- **曲线拟合**：线性、多项式（2–6 阶）、指数、带偏移的指数、幂函数、对数、高斯；给出参数、标准误差、R²、调整 R² 和残差标准差。
- **拟合精度经过验证**：拟合引擎用美国国家标准与技术研究院（NIST）的统计参考数据集（StRD）做测试，参数和标准误差通常与认证值一致到 6–9 位有效数字。
- **符合投稿要求**：尺寸以毫米为单位，内置单栏（85 mm）、1.5 栏、双栏（175 mm）和幻灯片尺寸；Arial 或 Times 字体，字号以磅为单位。
- **导出**：矢量 **PDF**（文字转为轮廓，中文也能正确显示）、**SVG**（可在 Illustrator、Inkscape 中继续编辑）、**PNG**（300 / 600 / 1200 dpi，文件内记录分辨率）。
- **配色**：默认使用色盲友好的 Okabe–Ito 配色，另有 Tableau 10、Viridis 和灰度。
- **数据**：表格编辑器，可以和 Excel、WPS、Numbers 互相复制粘贴；打开 Excel `.xlsx`（可选工作表）、CSV、TSV、文本文件，自动识别分隔符、表头、`时间 (s)` 这类带单位的列名、欧洲小数逗号，以及中文 Excel 保存的 GBK/GB18030 编码文件；列统计（个数、平均值、标准差、标准误、中位数、范围）。
- **项目**：自动保存、撤销和重做，一个项目就是一个 `.plotsmith` 文件。
- **界面语言**：简体中文和英文。

</details>

## 从源码运行

需要 Node.js 22.18 或更新版本。

```bash
git clone https://github.com/will21133/plotsmith.git
cd plotsmith && npm install
npm run app     # 在浏览器里打开
npm test
```

## 怎么做出来的

我是学生，开发时大量借助了 AI 编程工具，提交记录里都看得到。所以数字不能靠“相信我”，要拿 NIST 的答案来对。

## 相关工具

同一作者的其他免费开源软件（[网站](https://will21133.github.io/zh/)）：[Semsmith](https://github.com/will21133/semsmith)（结构方程模型）、[Qualsmith](https://github.com/will21133/qualsmith)（访谈与质性编码）、[Powersmith](https://github.com/will21133/powersmith)（样本量与功效）、[DOEsmith](https://github.com/will21133/doesmith)（试验设计与响应面）、[Effismith](https://github.com/will21133/effismith)（效率分析 DEA）、[Tidysmith](https://github.com/will21133/tidysmith)（数据清洗）、[Tracesmith](https://github.com/will21133/tracesmith)（从图表图片取数）、[Phylo Studio](https://github.com/will21133/phylo-studio)（系统发育树）。

## 许可证

[GPL-3.0](../LICENSE)。写论文用到了的话，可以按[这个文件](../CITATION.cff)引用。
