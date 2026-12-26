```mermaid
flowchart TD
    A["读文件"] --> B["按指定片段编辑"] --> C["运行命令验证"]
```

## 先看提示词中的具体要求

来源：`earendil-works/pi` → `packages/coding-agent/src/core/system-prompt.ts`

| 英文原文 | 中文对照 |
|---|---|
| `You are a coding assistant running inside pi, a coding agent harness. Help users inspect files, run commands, and modify code.` | 你是运行在编码代理框架 pi 中的编程助手，帮助用户检查文件、运行命令和修改代码。 |
| `<tools>`<br>`- read: Read file contents`<br>`- bash: Execute bash commands`<br>`- edit: Make surgical edits to files`<br>`- write: Create or overwrite files`<br>`Additional tools may be available.`<br>`</tools>` | `<tools>`<br>- `read`：读取文件内容<br>- `bash`：执行 Bash 命令<br>- `edit`：对文件做精准局部修改<br>- `write`：创建或覆盖文件<br>（可能还有其他扩展工具可用。）<br>`</tools>` |
| `<rules>`<br>`- Use bash for file operations like ls, rg, find`<br>`- Be concise in your responses`<br>`- Show file paths clearly when working with files`<br>`</rules>` | `<rules>`<br>- 使用 bash 完成 `ls`、`rg`、`find` 等文件查找操作<br>- 回复保持简洁<br>- 处理文件时清晰标明文件路径<br>`</rules>` |
| `<cwd>/path/to/project</cwd>` | `<cwd>当前项目工作目录</cwd>` |

> 读完感受：**短到极致**。没有任何长篇说教，把几乎全部注意力留给真实代码和用户自己的 `AGENTS.md`。

## 再查可用工具与参数

来源：`earendil-works/pi` → `packages/coding-agent/src/core/tools/*.ts`

| 工具名 | 工具提示词（核心原文 + 中文） | 关键参数 |
|---|---|---|
| **`read`** | *"Read the contents of a file. Supports text files and images. Output is truncated to max lines or KB. Use offset/limit for large files."*<br>读取文本或图片；超长自动截断，大文件用 `offset`/`limit` 分页续读。 | `path`（必填）、`offset?`（起始行，1-based）、`limit?`（最大行数） |
| **`edit`** | *"Make surgical edits to files."*<br>对文件做精准局部替换。 | `path`（必填）、`edits[]`（每项含 `oldText`、`newText`） |
| **`write`** | *"Create or overwrite files."*<br>创建新文件或整文件覆盖。 | `path`（必填）、`content`（必填） |
| **`bash`**（Win 为 `powershell`） | *"Execute a shell command in cwd. Output is truncated to last N lines or KB. If truncated, full output is saved to a temp file."*<br>执行命令；输出截尾，完整日志存临时文件并在返回值给 `full_output_path`。 | `command`（必填）、`timeout?`（超时秒数，默认无超时） |
| **`grep`** | *"Search file contents for a pattern. Respects .gitignore."*<br>按正则或字面量搜文件内容，自动遵守 `.gitignore`。 | `pattern`（必填）、`path?`、`glob?`、`ignoreCase?`、`literal?`、`context?`、`limit?` |
| **`find`** | *"Search for files by glob pattern. Respects .gitignore."*<br>按 glob 模式查找文件路径。 | `pattern`（必填）、`path?`、`limit?` |
| **`ls`** | *"List directory contents sorted alphabetically, includes dotfiles."*<br>按字母序列表目录，含隐藏文件，目录带 `/` 后缀。 | `path?`、`limit?` |
