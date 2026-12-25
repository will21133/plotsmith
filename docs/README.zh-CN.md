# Plotsmith：免费开源的科研绘图与曲线拟合软件

**Plotsmith 是一款免费、开源的科研绘图软件，支持 Mac 和 Windows，可以做出直接用于论文投稿的图，并内置 MCP 接口，让 Claude 等 AI 助手直接帮你作图。** 适合需要 Origin、GraphPad Prism 替代品的学生和研究者。

[下载](https://github.com/will21133/plotsmith/releases/latest) · [English](../README.md)

![Plotsmith 界面](images/screenshot.jpg)

## 它能做什么

从 Excel 复制数据粘贴进来，或者打开 CSV 文件，选一种图，在右侧面板里调整，需要的话加一条拟合曲线，然后按期刊要求的尺寸导出**矢量 PDF、SVG 或 300–1200 dpi 的 PNG**。

适合实验报告、课程设计、毕业论文和期刊论文里最常见的图：标准曲线、带误差棒的测量数据、分组比较、数据分布。完全离线使用，不需要注册账号，每个项目保存为一个文件。

## 功能

- **图的类型**：散点图、折线图、点线图、柱状图（可分组）、直方图、箱线图；一张图可以放多组数据。
- **误差棒**：纵向和横向，来自任意一列（标准差、标准误、置信区间）；名为 SD、SE、error、标准差的列会自动识别为误差。
- **坐标轴**：线性或对数刻度，自动或手动范围，次刻度、网格线、刻度朝内朝外、开放或封闭边框；标签支持上下标（`m^2`、`s^{-1}`、`H_2O`）。
- **曲线拟合**：线性、多项式（2–6 阶）、指数、带偏移的指数、幂函数、对数、高斯；给出参数、标准误差、R²、调整 R² 和残差标准差。
- **拟合精度经过验证**：拟合引擎用美国国家标准与技术研究院（NIST）的统计参考数据集（StRD）做测试，参数和标准误差通常与认证值一致到 6–9 位有效数字。
- **符合投稿要求**：尺寸以毫米为单位，内置单栏（85 mm）、1.5 栏、双栏（175 mm）和幻灯片尺寸；Arial 或 Times 字体，字号以磅为单位。
- **导出**：矢量 **PDF**（文字转为轮廓，中文也能正确显示）、**SVG**（可在 Illustrator、Inkscape 中继续编辑）、**PNG**（300 / 600 / 1200 dpi，文件内记录分辨率）。
- **配色**：默认使用色盲友好的 Okabe–Ito 配色，另有 Tableau 10、Viridis 和灰度。
- **数据**：表格编辑器，可以和 Excel、WPS、Numbers 互相复制粘贴；导入 CSV、TSV、文本文件，自动识别分隔符、表头、`时间 (s)` 这类带单位的列名、欧洲小数逗号，以及中文 Excel 保存的 GBK/GB18030 编码文件；列统计（个数、平均值、标准差、标准误、中位数、范围）。
- **项目**：自动保存、撤销和重做，一个项目就是一个 `.plotsmith` 文件。
- **界面语言**：简体中文和英文。

## 下载安装

在 [最新版本](https://github.com/will21133/plotsmith/releases/latest) 页面下载：

- **macOS**（Apple 芯片和 Intel）：下载 `.dmg`，打开后把 Plotsmith 拖进“应用程序”。软件暂未经过苹果公证，第一次打开时请右键点击 Plotsmith，选择“打开”。
- **Windows 10 / 11**：下载 `Plotsmith_x.y.z_x64-setup.exe`，为当前用户安装，不需要管理员权限。

每个 Windows 版本发布前，都会在 GitHub Actions 上自动安装、启动，并完成导入数据、绘制所有类型的图、导出 PDF/PNG/SVG 的自检。

## 让 AI 帮你作图（MCP）

在 Plotsmith 里点击 **连接 AI**，会显示适用于你电脑的完整配置。以 Claude 桌面版为例，在“设置 → 开发者 → 编辑配置”中加入：

```json
{
  "mcpServers": {
    "plotsmith": {
      "command": "/Applications/Plotsmith.app/Contents/Resources/resources/node",
      "args": ["/Applications/Plotsmith.app/Contents/Resources/resources/server/mcp.mjs"]
    }
  }
}
```

然后可以这样说：

> 把桌面上的 hooke.csv 导入 Plotsmith，画伸长量对质量的散点图，用 SD 列作误差棒，加线性拟合，按单栏尺寸导出 PDF 到桌面。

AI 可以使用 19 个工具：创建项目、导入数据、描述数据、创建和修改图、增删数据系列、曲线拟合、查看图片（返回 PNG 让 AI 自己检查）、导出文件。AI 和软件使用同一个项目文件夹，AI 做的修改一秒内就会出现在打开的窗口里，并且都可以撤销。

## 常见问题

**Mac 上有没有免费的 Origin 替代软件？**
有。Plotsmith 免费、开源，原生支持 macOS（Apple 芯片和 Intel）和 Windows。Origin 本身只支持 Windows。

**能代替 GraphPad Prism 画带误差棒的柱状图吗？**
分组柱状图、带误差棒的散点图、直方图和箱线图都可以。Plotsmith 目前不做方差分析等统计检验。

**投稿用的图怎么导出？**
选择尺寸预设（单栏宽 85 mm），字号保持 7–9 pt，导出 PDF。PDF 是矢量格式，文字已转为轮廓，期刊普遍接受，任意放大都清晰。如果期刊要求位图，导出 600 dpi 的 PNG。

**拟合结果准确吗？**
线性和多项式拟合使用 Householder QR 分解，非线性拟合使用 Levenberg–Marquardt 算法。测试用 NIST StRD 的认证值检查参数、标准误差和残差平方和。

**数据存在哪里？需要联网吗？**
完全离线。项目保存在“文稿/Plotsmith”文件夹中，不会上传任何数据。

**能直接打开 Excel 文件吗？**
可以在 Excel 中复制单元格后粘贴到 Plotsmith，或另存为 CSV。直接读取 `.xlsx` 已在计划中。

## 相关工具

同一作者的其他免费开源软件（[网站](https://will21133.github.io/zh/)）：[Semsmith](https://github.com/will21133/semsmith)（结构方程模型）、[Qualsmith](https://github.com/will21133/qualsmith)（访谈与质性编码）、[Powersmith](https://github.com/will21133/powersmith)（样本量与功效）、[DOEsmith](https://github.com/will21133/doesmith)（试验设计与响应面）、[Effismith](https://github.com/will21133/effismith)（效率分析 DEA）、[Tidysmith](https://github.com/will21133/tidysmith)（数据清洗）、[Tracesmith](https://github.com/will21133/tracesmith)（从图表图片取数）、[Phylo Studio](https://github.com/will21133/phylo-studio)（系统发育树）。

## 许可证

[GNU 通用公共许可证 v3.0 或更高版本](../LICENSE)。
