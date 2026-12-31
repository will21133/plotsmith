# Using Plotsmith with an AI assistant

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
| `heat_map` | Heat map of a table, or of the correlations between its columns, clustered if you like |
| `fit_curve` | Least-squares fit with parameters, standard errors and R² |
| `render_figure` | Returns a PNG so the assistant can look at the figure |
| `export_figure` | Saves PDF, SVG or PNG |

The MCP server and the app share the same project folder (`Documents/Plotsmith`), so changes an assistant makes appear in the open window within a second, and every change can be undone.
