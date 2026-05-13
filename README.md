# dida365-bridge

Kiro MCP Server for 滴答清单 (Dida365) — 通过 MCP 协议让 AI Agent 直接管理你的滴答清单任务。

## 功能

- 📁 `list_projects` — 列出所有项目（清单）
- 📋 `get_project_tasks` — 获取指定项目的所有任务
- 📄 `get_task` — 获取单个任务完整详情
- ✏️ `create_task` — 创建任务（标题、内容、截止日期、优先级、标签）
- 🔄 `update_task` — 更新任务字段
- ✅ `complete_task` — 标记任务完成
- 🗑️ `delete_task` — 删除任务
- 📂 `create_project` — 创建新项目/清单

## 前置条件

- Node.js 18+
- 滴答清单账号，并获取 API 口令（`设置 > 账户与安全 > API 口令`，格式为 `dp_xxx`）

## 安装

```bash
git clone https://github.com/strongxp/dida365-bridge.git
cd dida365-bridge
npm install
npm run build
```

## Kiro 配置

编辑 `~/.kiro/settings/mcp.json`，添加：

```json
{
  "mcpServers": {
    "dida365_bridge": {
      "command": "node",
      "args": ["/absolute/path/to/dida365-bridge/dist/index.js"],
      "env": {
        "DIDA365_TOKEN": "dp_your_token_here"
      }
    }
  }
}
```

## 环境变量

| 变量 | 必填 | 说明 |
|---|---|---|
| `DIDA365_TOKEN` | ✅ | 滴答清单 API 口令（`dp_xxx`） |
| `DIDA365_URL` | ❌ | API 基础 URL，默认 `https://api.dida365.com/open/v1` |

## 技术栈

- TypeScript + Node.js
- [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk)
- 滴答清单 Open API v1
