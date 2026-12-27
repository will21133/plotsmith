# 让 AI 助手用 Plotsmith 画图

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
