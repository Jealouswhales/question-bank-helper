# 题库对照助手 · Question Bank Helper

适用于 Chrome、Edge 和 Firefox 的浏览器扩展。导入自己的题库，在允许使用辅助工具的练习与复习场景中，核对网页题目、划词查询和截图识别。题库与匹配结果在浏览器本地处理，不需要账号或 API Key。

## 功能

- 导入带文字层的 PDF 或 JSON 题库，支持替换或追加。
- 在浏览器侧栏查询题干、匹配题目和查看参考答案。
- 支持框选网页截图、选择图片或粘贴截图，使用本地中英文 OCR。
- 支持选中文字后右键查询；可主动启用自动勾选支持的网页控件，提交仍由用户自行确认。
- 无需额外服务器，扩展内附 PDF.js 和 Tesseract OCR 资源。

## 安装

下载仓库 Release 中的 ZIP，解压后保留对应浏览器目录。

### Chrome / Edge（141 及以上）

1. 打开 `chrome://extensions` 或 `edge://extensions`。
2. 开启开发者模式，点击加载已解压的扩展程序。
3. 选择 `chrome-edge/` 文件夹，将扩展固定到工具栏。

### Firefox（128 及以上）

1. 打开 `about:debugging#/runtime/this-firefox`。
2. 点击临时载入附加组件，选择 `firefox/manifest.json`。
3. Firefox 重启后需要重新载入临时扩展。

## 快速体验

1. 在普通网页打开扩展侧栏，点击导入题库。
2. 选择根目录的 `sample-bank.json`，开始导入。
3. 在截图查题区域选择 `sample-question.png`。预期匹配结果为 A · 2 / C · 7，首次加载 OCR 模型可能需要数秒。

## 导入自己的题库

JSON 格式示例：

```json
[
  {
    "question": "地球唯一的天然卫星是什么？",
    "options": {"A": "火星", "B": "月球", "C": "金星"},
    "answer": "B"
  }
]
```

纯扫描版 PDF 须先转换成带文字层的 PDF。复杂排版或答案集中在文末的题库，建议参考示例 JSON 整理。

## 项目结构

| 路径 | 说明 |
| --- | --- |
| `chrome-edge/` | Chromium 浏览器扩展 |
| `firefox/` | Firefox 浏览器扩展 |
| `*/bank.mjs` | 题库解析、索引与匹配 |
| `*/page.mjs` | 网页识别与选项处理 |
| `*/sidebar.mjs` | 侧栏交互 |
| `*/pdfjs/` | PDF.js 解析库及字体映射 |
| `*/ocr/` | OCR 库、WASM 与语言模型 |
| `sample-bank.json` | 自制示例题库 |
| `sample-question.png` | 示例题目截图 |

两个浏览器使用独立的 manifest；修改共享逻辑时请同步相应文件。

## 隐私与使用说明

扩展使用当前标签页、脚本执行、本地存储及右键菜单权限；Chrome/Edge 另使用侧栏权限。导入的个人题库不会包含在公开项目中。请仅在允许使用辅助工具的练习与复习场景使用，遵守所在平台规则，并自行核对识别结果。

## 第三方组件

PDF.js、Tesseract.js、Tesseract Core 及 OCR 语言模型附带的许可证保留在各浏览器目录的 `pdfjs/` 与 `ocr/` 中。项目自身尚未指定开源许可证；第三方组件仍遵循各自许可。

完整使用说明见 [使用说明.txt](使用说明.txt)。
