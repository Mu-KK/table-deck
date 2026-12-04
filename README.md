# 表格汇报 Web · Table Deck

把多表格的 PPT 汇报搬到网页上：**粘贴表格 → 自动排版 → 16:9 网页演示**。

适合项目复盘、经营分析、供应商对比、设备评估、评分汇总等“一页多表”的汇报场景。不需要手工调整 PPT 版式：表格按真实内容高度自动分页、重复表头、缩放字号，并可在演示中直接编辑。

> Table Deck turns pasted spreadsheet ranges into an auto-laid-out 16:9 web presentation, with an Excel-like editor and in-slide editing.

---

## 功能

### 存储
- 资料库：按年份 / 月份归档汇报，新建、编辑、删除
- 汇报 → 章节 → 页面，内容自动保存到 SQLite
- 章节对应一份材料或 Excel 的一个 sheet
- 页面支持内容页 / 分隔页，显示/隐藏、排序
- 图片上传、粘贴截图、宽度 25%–100%、左/中/右对齐

### 粘贴
- Excel / WPS 区域（TSV，含多行单元格）
- 网页表格（HTML，保留 `rowspan` / `colspan` 合并单元格）
- Markdown 表格
- 一次粘贴多张表（空行分隔）
- **表格优先**：Excel 剪贴板同时带 HTML 和位图时，解析成表格而不是图片

### 编辑器（Excel 风格）
- 单击选区、`Shift+单击` 多选，双击/键入编辑
- 合并 / 拆分单元格、表头行标记
- 字体、字号、加粗、斜体、文字颜色、填充色、对齐、无框线
- 行列插入/删除、列宽/行高拖动
- 复制 / 剪切 / 粘贴、撤销 / 重做
- “从此处分页”：把当前块及后续内容移到同名续页
- 内容块拖动排序；页面标签、汇报页标签

### 汇报
- 封面 → 议程 → 章节分隔页 → 内容页
- 1280×720 固定画布，按窗口等比缩放，支持全屏
- 长表格自动分页、每页重复表头、不切断合并行、避免孤页
- 字号 16→10 自动拟合，表格行可填充页面剩余空间
- 演示中可点“编辑”直接修改：
  - 单元格文字、富文本（加粗/斜体/颜色/字号）
  - 单元格选区、对齐、填充色、当前行表头、无框线
  - 列宽、行高拖动
  - 文字块、页标题、页面标签
  - 图片宽度/对齐、内容块顺序
  - 撤销 / 重做
- 保存后同步回编辑模式与刷新后的页面

### 表格样式
- 自动识别（页面标题或表头）：默认 / 进度计划 / 供应商 / 评分 / 总结
- 也可在页面编辑器手动指定
- 进度计划：识别 `Due date / 完成时间 / 交期` 等列，自动追加只读日期换算列
- 总结评分：`Full score / 满分` 列灰底，厂商评分蓝字，工厂建议/备注列不染色

## 技术栈

- 后端：FastAPI + SQLAlchemy + SQLite（WAL）
- 前端：React 18 + TypeScript + Vite
- 排版：基于真实 DOM 测量后分页，不依赖固定行高估算

## 快速开始

需要 Python 3.10+ 与 Node.js 18+。

```powershell
cd excel_PPT-to-web\app
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

首次运行会创建 `.venv`、安装后端/前端依赖、构建前端并启动服务：

- Web：<http://127.0.0.1:8020>
- API 文档：<http://127.0.0.1:8020/docs>

指定监听地址与端口：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -HostName 0.0.0.0 -Port 8020
```

只准备环境：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup.ps1
```

### 手动启动（macOS / Linux）

```bash
cd app/backend
python -m venv ../.venv
../.venv/bin/pip install -r requirements.txt

cd ../frontend
npm install
npm run build

cd ../backend
../.venv/bin/python run.py --port 8020
```

## 使用流程

1. 新增汇报 → 填写名称和日期
2. 新建章节（一份材料 / 一个 sheet）
3. 在页面空白处 `Ctrl+V` 逐表粘贴
4. 需要时在“表格样式”里指定样式
5. 点“汇报模式”查看自动排版；演示中可点“编辑”微调
6. 切换页面/章节或进入汇报前会自动保存；`Ctrl+S` 可立即保存

## 数据

- 运行时数据库：`app/data/deck.db`（SQLite，首次启动自动创建）
- `DECK_DATABASE_URL` 可切换到其他 SQLite / PostgreSQL / MySQL
- `data/` 目录仅用于本地保存原始参考文件，**已被 `.gitignore` 排除，不会上传**

数据层级：

```text
Meeting（汇报）
└── Project（章节）
    └── Page（页面）
        ├── tables[]   # 表格
        ├── texts[]    # 文字块
        ├── assets[]   # 图片
        └── content_order
```

## API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET/POST | `/api/meetings` | 汇报列表 / 新建 |
| GET/PATCH/DELETE | `/api/meetings/{id}` | 详情（含章节）/ 修改（含议程）/ 删除 |
| POST | `/api/meetings/{id}/projects` | 新建章节（自动生成一个空白内容页） |
| GET/PATCH/DELETE | `/api/projects/{id}` | 章节详情 / 改名 / 删除（级联页面与图片） |
| GET | `/api/projects/{id}/pages` | 页面列表 |
| POST | `/api/projects/{id}/pages` | 新建内容页 / 分隔页 |
| PUT | `/api/projects/{id}/pages/order` | 页面排序 + 显隐 |
| PATCH/DELETE | `/api/pages/{id}` | 保存页面（带版本冲突检查）/ 删除 |
| POST | `/api/pages/{id}/split` | 从此处分页 |
| POST | `/api/pages/{id}/assets` | 上传图片（≤15 MB） |
| GET/DELETE | `/api/assets/{id}` | 读取 / 删除图片 |

页面载荷（`payload`）示例：

```jsonc
{
  "tables": [
    {
      "id": "t1",
      "rows": [["项目", "金额"], ["A", "100"]],
      "header_rows": [0],
      "spans": [{ "r": 1, "c": 0, "rs": 1, "cs": 2 }],
      "column_widths": [],
      "cell_styles": {}
    }
  ],
  "texts": [{ "id": "x1", "text": "结论…" }],
  "content_order": ["table:t1", "text:x1"],
  "image_layouts": { "3": { "width": 60, "align": "left" } },
  "table_variant": "summary"
}
```

## 目录

```text
excel_PPT-to-web/
├── app/
│   ├── backend/
│   │   ├── deck/                # FastAPI 应用
│   │   │   ├── models.py        # Meeting → Project → Page → Asset
│   │   │   ├── repository.py
│   │   │   ├── routers/
│   │   │   └── main.py
│   │   ├── tests/test_api.py
│   │   ├── requirements.txt
│   │   └── run.py
│   ├── frontend/
│   │   └── src/
│   │       ├── components/      # SpreadsheetTable、PageEditor、AgendaEditor…
│   │       ├── report/          # measure.ts 排版、ReportView 演示与编辑
│   │       ├── lib/             # 粘贴解析、富文本、日期列
│   │       └── App.tsx / styles.css
│   ├── data/                    # 运行时数据库与日志（不入库）
│   └── scripts/                 # setup.ps1 / start.ps1
├── data/                        # 本地原始参考文件（不入库）
├── pyrightconfig.json
└── README.md
```

## 测试

```bash
cd app/backend
../../.venv/Scripts/python -m pytest        # Windows
# 或
../.venv/bin/python -m pytest               # macOS / Linux
```

当前：6 个接口测试通过；`ruff` / `pyright` 0 error；前端 `tsc --noEmit` + `vite build` 通过。

## 已知边界

- 不含 PPT / PDF / Excel 文件导入导出
- 无用户体系、权限与多端协同；默认本机使用
- 议程按“章节”生成
- 页面无独立版本历史，仅保存时的版本冲突保护

## 隐私

仓库不包含任何公司名称、标识、客户数据或业务模板。`data/` 与 `app/data/` 均被 `.gitignore` 排除；提交前请勿强行 `git add -f` 这两个目录。