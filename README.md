<p align="center">
  <img src="src-tauri/icons/128x128.png" width="96" height="96" alt="Plotsmith icon">
</p>

<h1 align="center">Plotsmith</h1>

<p align="center">
  <b>Free, open-source scientific plotting and curve fitting for Mac and Windows, with an MCP server so AI assistants can make your figures.</b><br>
  A modern alternative to Origin, GraphPad Prism, SciDAVis and Veusz for students and researchers.
</p>

<p align="center">
  <a href="https://github.com/will21133/plotsmith/releases/latest">Download</a> ·
  <a href="#features">Features</a> ·
  <a href="#use-with-ai-assistants-mcp">AI / MCP</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="docs/README.zh-CN.md">中文说明</a>
</p>

<p align="center">
  <a href="https://github.com/will21133/plotsmith/actions/workflows/build.yml"><img src="https://github.com/will21133/plotsmith/actions/workflows/build.yml/badge.svg" alt="Build"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue" alt="GPL-3.0"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey" alt="macOS | Windows">
  <img src="https://img.shields.io/badge/MCP-server-6f42c1" alt="MCP server">
</p>

![Plotsmith editing a grouped bar chart with error bars](docs/images/screenshot.jpg)

## What is Plotsmith?

Plotsmith is a desktop application for making **publication-quality scientific figures** from tabular data. You paste data from Excel or open a CSV file, pick a chart type, adjust it in a property panel, fit a curve if you need one, and export a **vector PDF, SVG or 300–1200 dpi PNG** at the exact size a journal asks for.

It is built for the everyday work of students, lab and engineering courses, theses and papers: calibration curves, measurement series with error bars, comparisons between groups, distributions. It runs offline, needs no account, and stores each project as a single readable file.

Plotsmith also includes a **Model Context Protocol (MCP) server**. Claude and other AI assistants can import your data, build and restyle figures, fit curves and export files directly in Plotsmith, while you watch the changes and keep editing by hand.

## Features

| | |
|---|---|
| **Chart types** | Scatter, line, line + symbol, bar (grouped), histogram, box plot. Several series per figure. |
| **Error bars** | Vertical and horizontal, from any column (SD, SEM, CI). Columns named *SD*, *SE*, *error* are picked up automatically. |
| **Axes** | Linear or logarithmic, automatic or fixed limits, minor ticks, grid lines, ticks in or out, open or boxed frame. Labels support superscripts and subscripts (`m^2`, `s^{-1}`, `H_2O`). |
| **Curve fitting** | Linear, polynomial (degree 2–6), exponential, exponential with offset, power, logarithmic, Gaussian. Parameters with standard errors, R², adjusted R² and residual SD. |
| **Verified accuracy** | The fitting engine is tested against the [NIST Statistical Reference Datasets](https://www.itl.nist.gov/div898/strd/) (Norris, Pontius, Wampler, Misra1a, Chwirut2, DanWood, Eckerle4, Gauss1, Thurber, BoxBOD, MGH09). |
| **Journal-ready output** | Sizes in millimetres with presets for single column (85 mm), 1.5 column, double column (175 mm) and slides. Arial or Times, font size in points. |
| **Export** | Vector **PDF** (text converted to outlines, so it looks the same everywhere, including Chinese and other scripts), **SVG** for Illustrator or Inkscape, **PNG** at 300, 600 or 1200 dpi with the resolution stored in the file. |
| **Colours** | Colour-blind-safe Okabe–Ito palette by default; Tableau 10, Viridis and grayscale. |
| **Data** | Spreadsheet editor with copy and paste from Excel, Numbers and Google Sheets. Imports CSV, TSV and text files; detects delimiters, header rows, units in headers like `Time (s)`, European decimal commas and GB18030-encoded files from Chinese Excel. Column statistics (n, mean, SD, SEM, median, range). |
| **Projects** | Autosave, undo and redo, one `.plotsmith` file per project (plain JSON). |
| **Languages** | English and Simplified Chinese. |
| **AI** | Built-in MCP server with 19 tools. See below. |

<table>
  <tr>
    <td><img src="docs/images/scatter-fit.png" alt="Scatter plot with linear fit, equation and R squared in the legend"></td>
    <td><img src="docs/images/line.png" alt="Line plot with markers comparing two cooling curves"></td>
    <td><img src="docs/images/grouped-bar.png" alt="Grouped bar chart with error bars"></td>
  </tr>
  <tr>
    <td><img src="docs/images/histogram.png" alt="Histogram with automatic bin width"></td>
    <td><img src="docs/images/box.png" alt="Box plot with whiskers and outliers"></td>
    <td><img src="docs/images/zh-bar.png" alt="Bar chart with Chinese labels"></td>
  </tr>
</table>

## Download

Get the installer from the [latest release](https://github.com/will21133/plotsmith/releases/latest):

- **macOS** (Apple silicon and Intel): `Plotsmith_x.y.z_arm64.dmg` or `_x86_64.dmg`. Open the disk image and drag Plotsmith to Applications. The app is not notarised yet, so the first time, right-click Plotsmith and choose **Open**.
- **Windows 10 and 11**: `Plotsmith_x.y.z_x64-setup.exe`. Installs for the current user, no administrator rights needed.

Every Windows build is installed and started automatically on GitHub Actions, which then imports data, renders all figure types and exports PDF, PNG and SVG before the installer is published.

## Use with AI assistants (MCP)

Plotsmith ships an MCP server, so an assistant can do the plotting for you and you can refine the result in the app.

In Plotsmith, click **Connect AI**. It shows the exact configuration for your computer. For **Claude Desktop**, add it under *Settings → Developer → Edit Config*:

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

For **Claude Code**:

```bash
claude mcp add plotsmith -- /Applications/Plotsmith.app/Contents/Resources/resources/node /Applications/Plotsmith.app/Contents/Resources/resources/server/mcp.mjs
```

Then ask, for example:

> Import ~/Desktop/hooke.csv into Plotsmith, plot extension against mass with the SD column as error bars, add a linear fit, and export a single-column PDF to ~/Desktop/fig1.pdf.

| Tool | What it does |
|---|---|
| `list_projects`, `create_project`, `get_project` | Find or create projects (optionally with example data) |
| `import_data`, `add_sheet`, `describe_sheet` | Read CSV/TSV files or inline columns; column types and summary statistics |
| `create_figure`, `update_figure`, `get_figure`, `delete_figure` | Make figures; change size, fonts, axes, legend, palette, frame |
| `add_series`, `update_series`, `remove_series` | Add data series; change type, colour, markers, lines, fits |
| `fit_curve` | Least-squares fit with parameters, standard errors and R² |
| `render_figure` | Returns a PNG so the assistant can look at the figure |
| `export_figure` | Saves PDF, SVG or PNG |

The MCP server and the app share the same project folder (`Documents/Plotsmith`), so changes an assistant makes appear in the open window within a second, and every change can be undone.

## How Plotsmith compares

| | Plotsmith | Origin | GraphPad Prism | LabPlot | Veusz | matplotlib |
|---|---|---|---|---|---|---|
| Price | Free | Paid; student licence or limited learning edition | Paid | Free | Free | Free |
| Licence | GPL-3.0 | Proprietary | Proprietary | GPL | GPL | PSF-style |
| macOS and Windows | Yes | Windows only | Yes | Yes | Yes | Yes (library) |
| No coding needed | Yes | Yes | Yes | Yes | Yes | No |
| Fit parameter standard errors | Yes | Yes | Yes | Yes | No | Via SciPy |
| AI assistants can operate it (MCP) | Yes | No | No | No | No | No |

Origin and Prism do much more (advanced statistics, scripting, 3D, many more fits). Plotsmith focuses on the figures most people make every week and on doing them well.

## FAQ

**Is there a free alternative to Origin for Mac?**
Yes. Plotsmith is free, open source and runs natively on macOS (Apple silicon and Intel) and Windows. Origin itself only runs on Windows.

**Can Plotsmith replace GraphPad Prism for bar charts with error bars?**
For grouped bar charts, scatter plots with error bars, histograms and box plots, yes. It does not run statistical tests such as ANOVA.

**How do I export a figure for a journal?**
Choose a size preset (single column is 85 mm wide), keep the font at 7–9 pt, and export as PDF. The PDF is vector, with text converted to outlines, which journals accept and which prints sharply at any size. Use PNG at 600 dpi if the journal asks for a raster image.

**How accurate is the curve fitting?**
Linear and polynomial fits use Householder QR decomposition; nonlinear fits use Levenberg–Marquardt. The test suite checks parameters, standard errors and residual sums of squares against certified NIST StRD values, typically to 6–9 significant digits.

**Can AI make the figures for me?**
Yes. Connect Claude Desktop, Claude Code or another MCP client as shown above. The assistant works on real Plotsmith projects, so you can open and adjust its figures by hand afterwards.

**Does it work offline? Where is my data?**
Completely offline. Projects are stored as `.plotsmith` files in `Documents/Plotsmith`. Nothing is uploaded.

**Can I open Excel files?**
Copy the cells in Excel and paste them into Plotsmith, or save the sheet as CSV. Direct `.xlsx` import is planned.

## Build from source

Requirements: Node.js 22.18 or newer; for the desktop app also Rust (stable).

```bash
git clone https://github.com/will21133/plotsmith.git
cd plotsmith
npm install
npm test          # 101 tests, including NIST accuracy checks and an MCP session
npm run app       # opens Plotsmith in your browser at http://127.0.0.1:5188
npm run desktop   # macOS app and disk image
npm run desktop:win   # Windows installer (run on Windows)
```

Project layout: `core/` data model, renderer, fitting and statistics (pure TypeScript, shared by everything); `app/` local service, PDF and PNG export; `mcp/` MCP server; `web/` React interface; `src-tauri/` desktop shell.

## Related tools

From the same author, all free and open source ([website](https://will21133.github.io)): [Semsmith](https://github.com/will21133/semsmith) (structural equation models) · [Qualsmith](https://github.com/will21133/qualsmith) (interviews and qualitative coding) · [Powersmith](https://github.com/will21133/powersmith) (sample size and power) · [DOEsmith](https://github.com/will21133/doesmith) (design of experiments, response surfaces) · [Effismith](https://github.com/will21133/effismith) (efficiency analysis, DEA) · [Tidysmith](https://github.com/will21133/tidysmith) (data cleaning) · [Tracesmith](https://github.com/will21133/tracesmith) (numbers from chart images) · [Phylo Studio](https://github.com/will21133/phylo-studio) (phylogenetic trees).

## Contributing

Bug reports and feature requests are welcome in [Issues](https://github.com/will21133/plotsmith/issues). Please include the figure settings or a small data file that shows the problem. Pull requests should keep `npm test` and `npm run typecheck` passing.

## Citing Plotsmith

If Plotsmith helped your work, you can cite it using the metadata in [CITATION.cff](CITATION.cff) (GitHub shows a "Cite this repository" button).

## License

[GNU General Public License v3.0 or later](LICENSE). Third-party components are listed in the desktop app under `resources/licenses`.
