#!/usr/bin/env node
/**
 * dida365_bridge - Kiro MCP Server for 滴答清单 (Dida365)
 *
 * Exposes Dida365 Open API as MCP tools for Kiro AI Agent.
 * API Base: https://api.dida365.com/open/v1
 *
 * Environment variables:
 *   DIDA365_TOKEN - Dida365 Personal Access Token (dp_xxx, from 设置 > 账户与安全 > API 口令)
 *   DIDA365_URL   - Optional override for API base URL (default: https://api.dida365.com/open/v1)
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// ─── Config ──────────────────────────────────────────────────────────────────

const DIDA365_URL = (
  process.env.DIDA365_URL ?? "https://api.dida365.com/open/v1"
).replace(/\/$/, "");
const DIDA365_TOKEN = process.env.DIDA365_TOKEN ?? "";

if (!DIDA365_TOKEN) {
  process.stderr.write("[dida365_bridge] WARNING: DIDA365_TOKEN is not set\n");
}

// ─── API Helpers ─────────────────────────────────────────────────────────────

async function didaRequest<T>(
  method: string,
  path: string,
  body?: unknown
): Promise<T> {
  const url = `${DIDA365_URL}${path}`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${DIDA365_TOKEN}`,
  };

  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`Dida365 API ${method} ${path} failed (${res.status}): ${text}`);
  }

  // Some endpoints return empty body (204 No Content)
  const contentType = res.headers.get("content-type") ?? "";
  if (res.status === 204 || !contentType.includes("application/json")) {
    return undefined as unknown as T;
  }

  return res.json() as Promise<T>;
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface Project {
  id: string;
  name: string;
  color?: string;
  sortOrder?: number;
  viewMode?: string;   // "list" | "kanban" | "timeline"
  kind?: string;       // "TASK" | "NOTE"
  closed?: boolean;
}

interface Task {
  id: string;
  projectId: string;
  title: string;
  content?: string;
  desc?: string;
  isAllDay?: boolean;
  startDate?: string;  // ISO 8601, e.g. "2019-11-13T03:00:00+0000"
  dueDate?: string;
  timeZone?: string;
  reminders?: string[];
  repeatFlag?: string;
  priority?: number;   // 0=none, 1=low, 3=medium, 5=high
  status?: number;     // 0=normal, 2=completed
  completedTime?: string;
  sortOrder?: number;
  items?: ChecklistItem[];
  tags?: string[];
}

interface ChecklistItem {
  id?: string;
  title: string;
  status?: number;  // 0=normal, 1=completed
  completedTime?: string;
  isAllDay?: boolean;
  sortOrder?: number;
  startDate?: string;
  timeZone?: string;
}

// Priority labels for display
const PRIORITY_LABELS: Record<number, string> = {
  0: "无",
  1: "低",
  3: "中",
  5: "高",
};

function formatTask(task: Task): string {
  const lines: string[] = [
    `📌 ${task.title}`,
    `   ID: ${task.id} | 项目: ${task.projectId}`,
  ];
  if (task.content) lines.push(`   内容: ${task.content.slice(0, 100)}${task.content.length > 100 ? "…" : ""}`);
  if (task.dueDate) lines.push(`   截止: ${task.dueDate.slice(0, 10)}`);
  if (task.startDate) lines.push(`   开始: ${task.startDate.slice(0, 10)}`);
  if (task.priority !== undefined && task.priority > 0) {
    lines.push(`   优先级: ${PRIORITY_LABELS[task.priority] ?? task.priority}`);
  }
  if (task.tags && task.tags.length > 0) lines.push(`   标签: ${task.tags.join(", ")}`);
  if (task.status === 2) lines.push("   ✅ 已完成");
  return lines.join("\n");
}

// ─── MCP Server ───────────────────────────────────────────────────────────────

const server = new McpServer({
  name: "dida365_bridge",
  version: "1.0.0",
});

// ── Tool: list_projects ───────────────────────────────────────────────────────
server.tool(
  "list_projects",
  "列出滴答清单中所有项目（清单）。返回项目 ID、名称、颜色等信息。",
  {},
  async () => {
    const projects = await didaRequest<Project[]>("GET", "/project");

    const active = projects.filter((p) => !p.closed);
    const closed = projects.filter((p) => p.closed);

    const fmt = (p: Project) =>
      `  [${p.id}] ${p.name}${p.color ? ` (${p.color})` : ""}${p.viewMode ? ` | ${p.viewMode}` : ""}`;

    const lines = [
      `📁 共 ${active.length} 个活跃项目，${closed.length} 个已归档项目：`,
      "",
      "── 活跃 ──",
      ...active.map(fmt),
    ];
    if (closed.length > 0) {
      lines.push("", "── 已归档 ──", ...closed.map(fmt));
    }

    return {
      content: [{ type: "text" as const, text: lines.join("\n") }],
    };
  }
);

// ── Tool: get_project_tasks ───────────────────────────────────────────────────
server.tool(
  "get_project_tasks",
  "获取指定项目（清单）中的所有任务。需要提供项目 ID（可通过 list_projects 获取）。",
  {
    project_id: z.string().describe("项目 ID，例如 '5d6304eca0b0e8dcf0856ede'"),
  },
  async ({ project_id }) => {
    const result = await didaRequest<{ id: string; tasks: Task[]; columns?: unknown[] }>(
      "GET",
      `/project/${project_id}/data`
    );

    const tasks = result.tasks ?? [];
    const active = tasks.filter((t) => t.status !== 2);
    const done = tasks.filter((t) => t.status === 2);

    if (tasks.length === 0) {
      return {
        content: [{ type: "text" as const, text: "该项目暂无任务。" }],
      };
    }

    const lines = [`📋 项目 ${project_id} 共 ${tasks.length} 个任务：`, ""];
    if (active.length > 0) {
      lines.push("── 进行中 ──", ...active.map(formatTask), "");
    }
    if (done.length > 0) {
      lines.push("── 已完成 ──", ...done.map(formatTask));
    }

    return {
      content: [{ type: "text" as const, text: lines.join("\n") }],
    };
  }
);

// ── Tool: get_task ────────────────────────────────────────────────────────────
server.tool(
  "get_task",
  "获取指定任务的完整详情。需要项目 ID 和任务 ID。",
  {
    project_id: z.string().describe("项目 ID"),
    task_id: z.string().describe("任务 ID"),
  },
  async ({ project_id, task_id }) => {
    const task = await didaRequest<Task>("GET", `/project/${project_id}/task/${task_id}`);

    const lines = [
      `📄 任务详情`,
      `标题: ${task.title}`,
      `ID: ${task.id}`,
      `项目: ${task.projectId}`,
      `状态: ${task.status === 2 ? "✅ 已完成" : "⏳ 进行中"}`,
      `优先级: ${PRIORITY_LABELS[task.priority ?? 0] ?? task.priority ?? "无"}`,
    ];
    if (task.content) lines.push(`\n内容:\n${task.content}`);
    if (task.desc) lines.push(`\n描述:\n${task.desc}`);
    if (task.startDate) lines.push(`开始时间: ${task.startDate}`);
    if (task.dueDate) lines.push(`截止时间: ${task.dueDate}`);
    if (task.tags && task.tags.length > 0) lines.push(`标签: ${task.tags.join(", ")}`);
    if (task.items && task.items.length > 0) {
      lines.push(`\n子任务 (${task.items.length}):`);
      task.items.forEach((item) => {
        const check = item.status === 1 ? "☑" : "☐";
        lines.push(`  ${check} ${item.title}`);
      });
    }
    if (task.completedTime) lines.push(`完成时间: ${task.completedTime}`);

    return {
      content: [{ type: "text" as const, text: lines.join("\n") }],
    };
  }
);

// ── Tool: create_task ─────────────────────────────────────────────────────────
server.tool(
  "create_task",
  "在滴答清单指定项目中创建新任务。返回创建的任务详情。",
  {
    title: z.string().describe("任务标题（必填）"),
    project_id: z.string().describe("目标项目 ID（必填，通过 list_projects 获取）"),
    content: z.string().optional().describe("任务正文内容（支持 Markdown）"),
    due_date: z
      .string()
      .optional()
      .describe("截止日期，格式 YYYY-MM-DD 或 ISO 8601，例如 '2025-12-31'"),
    start_date: z.string().optional().describe("开始日期，格式同上"),
    priority: z
      .enum(["0", "1", "3", "5"])
      .optional()
      .default("0")
      .describe("优先级：0=无, 1=低, 3=中, 5=高"),
    tags: z
      .array(z.string())
      .optional()
      .describe("标签列表，例如 ['工作', '重要']"),
  },
  async ({ title, project_id, content, due_date, start_date, priority, tags }) => {
    const body: Record<string, unknown> = {
      title,
      projectId: project_id,
      priority: Number(priority ?? "0"),
    };

    if (content) body.content = content;
    if (tags && tags.length > 0) body.tags = tags;

    // Normalize date to Dida365 format: "2019-11-13T03:00:00+0000"
    const toDidaDate = (d: string) => {
      if (d.includes("T")) return d;
      return `${d}T00:00:00+0000`;
    };
    if (due_date) body.dueDate = toDidaDate(due_date);
    if (start_date) body.startDate = toDidaDate(start_date);

    const task = await didaRequest<Task>("POST", "/task", body);

    return {
      content: [
        {
          type: "text" as const,
          text: [
            `✅ 任务创建成功！`,
            ``,
            formatTask(task),
          ].join("\n"),
        },
      ],
    };
  }
);

// ── Tool: update_task ─────────────────────────────────────────────────────────
server.tool(
  "update_task",
  "更新已有任务的标题、内容、截止日期、优先级等字段。",
  {
    task_id: z.string().describe("任务 ID"),
    project_id: z.string().describe("任务所属项目 ID"),
    title: z.string().optional().describe("新标题"),
    content: z.string().optional().describe("新内容"),
    due_date: z.string().optional().describe("新截止日期，格式 YYYY-MM-DD"),
    start_date: z.string().optional().describe("新开始日期，格式 YYYY-MM-DD"),
    priority: z
      .enum(["0", "1", "3", "5"])
      .optional()
      .describe("新优先级：0=无, 1=低, 3=中, 5=高"),
    tags: z.array(z.string()).optional().describe("新标签列表（会替换原有标签）"),
  },
  async ({ task_id, project_id, title, content, due_date, start_date, priority, tags }) => {
    // First fetch existing task to merge fields (Dida365 update requires full object)
    const existing = await didaRequest<Task>("GET", `/project/${project_id}/task/${task_id}`);

    const toDidaDate = (d: string) => {
      if (d.includes("T")) return d;
      return `${d}T00:00:00+0000`;
    };

    const body: Record<string, unknown> = {
      ...existing,
      id: task_id,
      projectId: project_id,
    };

    if (title !== undefined) body.title = title;
    if (content !== undefined) body.content = content;
    if (priority !== undefined) body.priority = Number(priority);
    if (tags !== undefined) body.tags = tags;
    if (due_date !== undefined) body.dueDate = toDidaDate(due_date);
    if (start_date !== undefined) body.startDate = toDidaDate(start_date);

    const task = await didaRequest<Task>("POST", `/task/${task_id}`, body);

    return {
      content: [
        {
          type: "text" as const,
          text: [`✅ 任务已更新！`, ``, formatTask(task)].join("\n"),
        },
      ],
    };
  }
);

// ── Tool: complete_task ───────────────────────────────────────────────────────
server.tool(
  "complete_task",
  "将指定任务标记为已完成。",
  {
    project_id: z.string().describe("任务所属项目 ID"),
    task_id: z.string().describe("要完成的任务 ID"),
  },
  async ({ project_id, task_id }) => {
    await didaRequest<unknown>("POST", `/project/${project_id}/closed-tasks`, {
      items: [{ taskId: task_id, projectId: project_id }],
    });

    return {
      content: [
        {
          type: "text" as const,
          text: `✅ 任务 "${task_id}" 已标记为完成！`,
        },
      ],
    };
  }
);

// ── Tool: delete_task ─────────────────────────────────────────────────────────
server.tool(
  "delete_task",
  "永久删除指定任务。此操作不可撤销。",
  {
    project_id: z.string().describe("任务所属项目 ID"),
    task_id: z.string().describe("要删除的任务 ID"),
  },
  async ({ project_id, task_id }) => {
    await didaRequest<unknown>("DELETE", `/project/${project_id}/task/${task_id}`, {
      deleteAll: "false",
    });

    return {
      content: [
        {
          type: "text" as const,
          text: `🗑️ 任务 "${task_id}" 已删除。`,
        },
      ],
    };
  }
);

// ── Tool: create_project ──────────────────────────────────────────────────────
server.tool(
  "create_project",
  "在滴答清单中创建新项目（清单）。",
  {
    name: z.string().describe("项目名称"),
    color: z
      .string()
      .optional()
      .describe("项目颜色，十六进制格式，例如 '#FF6060'"),
    view_mode: z
      .enum(["list", "kanban", "timeline"])
      .optional()
      .default("list")
      .describe("视图模式：list（列表）、kanban（看板）、timeline（时间轴）"),
  },
  async ({ name, color, view_mode }) => {
    const body: Record<string, unknown> = { name, viewMode: view_mode ?? "list" };
    if (color) body.color = color;

    const project = await didaRequest<Project>("POST", "/project", body);

    return {
      content: [
        {
          type: "text" as const,
          text: [
            `✅ 项目创建成功！`,
            `名称: ${project.name}`,
            `ID: ${project.id}`,
            `颜色: ${project.color ?? "默认"}`,
            `视图: ${project.viewMode ?? "list"}`,
          ].join("\n"),
        },
      ],
    };
  }
);

// ─── Start server ─────────────────────────────────────────────────────────────

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write("[dida365_bridge] MCP Server started, waiting for connections...\n");
}

main().catch((err) => {
  process.stderr.write(`[dida365_bridge] Fatal error: ${err}\n`);
  process.exit(1);
});
