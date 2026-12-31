# Plotsmith: scientific plots with error bars and curve fits

Open an Excel file, or paste a table, and get a figure you can put in a paper: error bars, fitted line, right size in millimetres, vector PDF. Free, in the browser or on Mac, Windows and Linux.

[**Use it in the browser**](https://will21133.github.io/plotsmith/online/) · [**Download**](https://github.com/will21133/plotsmith/releases/latest) · [How the numbers are checked](https://will21133.github.io/checks/) · [中文](docs/README.zh-CN.md)

![Opening an Excel file with six measurements, making a scatter plot, adding a linear fit and exporting it](docs/images/demo.gif)

That is the whole job, start to finish. The column called *SD* became the error bars by itself, and the figure is 85 mm wide, one journal column, with 8 pt text.

I made it because Origin runs on Windows only and costs money, Excel charts need a lot of fixing before anyone can print them, and matplotlib means writing code for every small change.

## What you can draw

<table>
  <tr>
    <td><img src="docs/images/scatter-fit.png" alt="Scatter plot with a linear fit, its equation and R squared"></td>
    <td><img src="docs/images/line.png" alt="Two cooling curves with markers"></td>
    <td><img src="docs/images/grouped-bar.png" alt="Grouped bars with error bars"></td>
  </tr>
  <tr>
    <td><img src="docs/images/histogram.png" alt="Histogram"></td>
    <td><img src="docs/images/box.png" alt="Box plot with outliers"></td>
    <td><img src="docs/images/zh-bar.png" alt="Bar chart with Chinese labels"></td>
  </tr>
</table>

Scatter, line, grouped bar, histogram and box plots, and means of groups with error bars. Several figures can go on one page as A, B, C. Fits: straight line, polynomial, exponential, power, logarithm, Gaussian, each with standard errors and R².

For groups it runs the usual tests (Welch's t test, paired t test, Mann-Whitney, one-way ANOVA with Tukey, two-way ANOVA, repeated-measures ANOVA, mixed ANOVA for groups measured several times), draws the brackets with stars or p values, and writes the sentence for the caption. The tests agree with SciPy, statsmodels, pingouin or the R package car to at least six digits. Which test fits your study is still for you to decide.

<img src="docs/images/means.png" width="420" alt="Means of four groups with single values, error bars and brackets with stars">

**It does not do** three or more factors, 3D or contour plots. It cannot open Origin files. [LabPlot](https://labplot.org) is free, does more kinds of 2D plots and reads some Origin files. For 3D and contour plots use Origin, Python or gnuplot.

## Can I trust the fits?

You can check them. NIST, the US standards institute, publishes data sets with certified answers for testing exactly this. Two of them, fitted with Plotsmith:

| Data set | | Plotsmith | NIST |
|---|---|---|---|
| Norris, straight line | slope | 1.002116818020 | 1.00211681802045 |
| | its standard error | 0.000429796848 | 0.000429796848199937 |
| DanWood, power law | factor | 0.7688622618 | 0.76886226176 |
| | exponent | 3.8604055871 | 3.8604055871 |

[The tests](tests/fit-nist.test.ts) run twelve of these data sets on every change, including three of the hard nonlinear ones (Thurber, MGH09, BoxBOD).

## Install

| | |
|---|---|
| Mac with an M-series chip | [`…_arm64.dmg`](https://github.com/will21133/plotsmith/releases/latest) |
| Mac with Intel | [`…_x86_64.dmg`](https://github.com/will21133/plotsmith/releases/latest) |
| Windows 10 or 11 | [`…_x64-setup.exe`](https://github.com/will21133/plotsmith/releases/latest) |
| Linux (Ubuntu 22.04 or newer) | [`….deb` or `….AppImage`](https://github.com/will21133/plotsmith/releases/latest) |

Your computer will warn you the first time, because I have not bought a developer certificate. On a Mac, open **System Settings → Privacy & Security** and choose **Open Anyway**. On Windows, **More info → Run anyway**. If that makes you uneasy, the installers are built in public by [GitHub Actions](https://github.com/will21133/plotsmith/actions) from the code you see here, or you can run it from source (below).

It works offline and has no account. Projects are plain files in `Documents/Plotsmith`. It goes online only when you ask it to check for a new version, and then it asks GitHub for the version number and nothing more.

## Letting an AI do it

If you use Claude or another assistant that supports MCP, it can draw in Plotsmith for you: "plot hooke.csv with SD as error bars, fit a line, export one column wide". You see every change in the open window and can undo it. [How to connect it](docs/ai-assistants.md). Without an assistant nothing is missing.

## FAQ

**Will a journal accept the PDF?** The text is converted to outlines, so it looks the same everywhere and never asks for a font. If the journal wants a bitmap, export PNG at 600 or 1200 dpi.

**My labels are in Chinese, or need subscripts.** Both work. Write `H_2O`, `m^2` or `s^{-1}`.

**Is it finished?** No, it is an early version. It does the kinds of figures above well. Tell me what stops you: [open an issue](https://github.com/will21133/plotsmith/issues).

<details>
<summary><b>Everything it can do, in detail</b></summary>

| | |
|---|---|
| **Comparisons** | Means of groups with SD, SEM or 95 % CI and single values; one or two factors, side by side; Welch, paired, Mann-Whitney, one-way ANOVA with Tukey, two-way ANOVA (Type III, unequal groups allowed), repeated-measures ANOVA and mixed ANOVA (one factor between subjects, one within; unequal groups allowed) with Greenhouse–Geisser correction, from wide tables or long ones with a column for the subject; Holm correction for several pairs. |
| **Heat maps** | The numbers of a table as colours, or a correlation map (Pearson or Spearman, whole or lower half) with numbers and stars. Hierarchical clustering of rows and columns with trees (average, complete, single, Ward), and z scores by row or column. |
| **Pages** | Several figures on one page with letters; each keeps its size and font size. |
| **Chart types** | Scatter, line, line + symbol, bar (grouped), histogram, box plot, means of groups. Several series per figure. |
| **Error bars** | Vertical and horizontal, from any column (SD, SEM, CI). Columns named *SD*, *SE*, *error* are picked up automatically. |
| **Axes** | Linear or logarithmic, automatic or fixed limits, minor ticks, grid lines, ticks in or out, open or boxed frame. Labels support superscripts and subscripts (`m^2`, `s^{-1}`, `H_2O`). |
| **Curve fitting** | Linear, polynomial (degree 2–6), exponential, exponential with offset, power, logarithmic, Gaussian. Parameters with standard errors, R², adjusted R² and residual SD. |
| **Verified accuracy** | The fitting engine is tested against the [NIST Statistical Reference Datasets](https://www.itl.nist.gov/div898/strd/) (Norris, Pontius, Wampler, Misra1a, Chwirut2, DanWood, Eckerle4, Gauss1, Thurber, BoxBOD, MGH09). |
| **Journal-ready output** | Sizes in millimetres with presets for single column (85 mm), 1.5 column, double column (175 mm) and slides. Arial or Times, font size in points. |
| **Export** | Vector **PDF** (text converted to outlines, so it looks the same everywhere, including Chinese and other scripts), **SVG** for Illustrator or Inkscape, **PNG** at 300, 600 or 1200 dpi with the resolution stored in the file. |
| **Colours** | Colour-blind-safe Okabe–Ito palette by default; Tableau 10, Viridis and grayscale. |
| **Data** | Spreadsheet editor with copy and paste from Excel, Numbers and Google Sheets. Opens Excel `.xlsx` (choose the sheet), CSV, TSV and text files; detects delimiters, header rows, units in headers like `Time (s)`, European decimal commas and GB18030-encoded files from Chinese Excel. Column statistics (n, mean, SD, SEM, median, range). |
| **Projects** | Autosave, undo and redo, one `.plotsmith` file per project (plain JSON). |
| **Languages** | English and Simplified Chinese. |
| **AI** | Built-in MCP server with 20 tools. |

</details>

## Running from source

Node.js 22.18 or newer.

```bash
git clone https://github.com/will21133/plotsmith.git
cd plotsmith && npm install
npm run app     # opens in your browser
npm test
```

`npm run desktop` builds the Mac app and `npm run desktop:win` the Windows installer; both need Rust.

## How it was made

I am a student, and I built this with a lot of help from AI coding tools; the commit history shows it. That is why the numbers are tested against NIST instead of being taken on trust.

## Related tools

From the same author, all free and open source ([website](https://will21133.github.io)): [Semsmith](https://github.com/will21133/semsmith) (structural equation models) · [Qualsmith](https://github.com/will21133/qualsmith) (interviews and qualitative coding) · [Powersmith](https://github.com/will21133/powersmith) (sample size and power) · [DOEsmith](https://github.com/will21133/doesmith) (design of experiments, response surfaces) · [Effismith](https://github.com/will21133/effismith) (efficiency analysis, DEA) · [Tidysmith](https://github.com/will21133/tidysmith) (data cleaning) · [Tracesmith](https://github.com/will21133/tracesmith) (numbers from chart images) · [Phylo Studio](https://github.com/will21133/phylo-studio) (phylogenetic trees).

## Licence

[GPL-3.0](LICENSE). If it helped with a paper, there is a [citation file](CITATION.cff).
