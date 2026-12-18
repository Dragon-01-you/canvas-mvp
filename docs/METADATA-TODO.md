# xh-draftboard · 元数据待填清单

> **2026-12-18 结论：重新授权后已在新会话实测，三种写操作仍全部 403。**
> 新令牌身份是 `Dragon-01-you`（用户身份已确认），但实测：
>
> | 操作 | 结果 |
> |---|---|
> | `PATCH repos/...`（description） | `403 Resource not accessible by integration` |
> | `PUT repos/.../topics` | `403 Resource not accessible by integration` |
> | `PATCH repos/... -f homepage` | `403 Resource not accessible by integration` |
>
> 说明这个连接器拿到的仍是 App 安装令牌，**权限集合里没有 `Administration: write`**，
> 重新授权不会改变这一点。**下面的第 1/2/3 节只能人工在网页填，不要再试 API。**
>
> 人工入口：<https://github.com/Dragon-01-you/xh-draftboard/settings> → 页面顶部 About 齿轮

## 背景

`description` / `topics` / `homepage` / 社交预览图都属 GitHub 应用的
`administration:write` 权限。连接器给的是 `ghu_` 前缀的 App 安装令牌，
上面已实测三种 PATCH 全部 403，**换会话重新授权也无效**。

同类项目 `jdevalk/skills`（112★）在它的 github-repo skill 里也写明：
「these can't be set via files alone, remind the user to update the About section」。
**这不是我们工具的缺陷，是 GitHub 的权限设计。**

人工兜底入口：<https://github.com/Dragon-01-you/xh-draftboard/settings>

---

## 1. Description（最重要，前 100 字符决定生死）

GitHub 搜索结果和仓库卡片**只显示前 ~100 字符**，所以检索词必须压在最前面。

### 直接复制这段

```
JSON Canvas 1.0 本地优先思考画布 + Obsidian 原生可开 + MCP 服务让本地 AI 安全写入 .canvas | Local-first thinking canvas & whiteboard for AI agents: Obsidian-compatible, MCP server with permissioned writes
```

**为什么这么排**：
- 前 100 字符内已含 `JSON Canvas` / `Obsidian` / `MCP` / `thinking canvas` / `whiteboard` 五个检索词
- 旧的 `XH-思维稿桌 · 本地优先思维画布` 里**没有一个词是别人会去搜的**
- 中英各一半：中文用户搜中文词，英文用户搜英文词，两边都能命中

短的备选（如果嫌长）：

```
Local-first thinking canvas for AI agents: JSON Canvas 1.0 + Obsidian native + MCP server with permissioned AI writes
```

## 2. Topics（20 个，直接复制粘贴，用逗号分隔）

```
obsidian, obsidian-canvas, json-canvas, mcp, model-context-protocol, ai-agents, local-first, whiteboard, infinite-canvas, knowledge-management, pkm, second-brain, note-taking, visual-thinking, node-editor, react-flow, xyflow, ai-workflow, canvas, ai-tools
```

**这些词是按竞争量挑的（本轮实测 `total_count`）**：

| topic | 仓库数 | 定位 |
|---|---|---|
| `thinking-canvas` | **1** | 几乎无人占，加了就第一（但搜的人少） |
| `obsidian-canvas` | 51 | 低竞争，**主攻** |
| `json-canvas` | 55 | 标准名 + 低竞争，**主攻** |
| `visual-thinking` | 74 | 低竞争，**主攻** |
| `obsidian + mcp + canvas` 三词组合 | **23** | 最值得争夺的检索面 |
| `infinite-canvas` | 616 | 中等 |
| `local-first` | 44,406 | 大池，只做归类 |
| `model-context-protocol` | 57,553 | 大池，只做归类 |
| `ai-agents` | 543,417 | 特大池，纯分类 |

## 3. Homepage（可选，但填了有用）

如果暂时没有独立站点，填仓库自身也比空着好：

```
https://github.com/Dragon-01-you/xh-draftboard
```

## 4. Social preview（必须人工，无任何 API）

- 文件已在仓库里：`assets/social_preview.jpg`（1280×640，81KB）
- Settings → Social preview → Upload image
- **API 完全查不到这个字段**，只能人眼确认

---

## 5. 填完后的验收（唯一算数的标准）

```bash
python3 scripts/discoverability.py --repo Dragon-01-you/xh-draftboard \
  --keywords "obsidian,json canvas,mcp,whiteboard,local-first"
```

期望：目标词进入前 20 名。**如果还是进不去，说明词选错了或缺外链，不要当成已解决。**

### 本轮实测基线（填之前的真实状态）

| 查询 | 结果 | 该词总仓库数 |
|---|---|---|
| `xh-draftboard`（仓库名） | 第 1 名 | 1 |
| `obsidian` | 未进前 20 | 110,103 |
| `json canvas` | 未进前 20 | 1,075 |
| `mcp` | 未进前 20 | 609,239 |
| `whiteboard` | 未进前 20 | 25,691 |
| `local-first` | 未进前 20 | 133,814 |
| `obsidian canvas mcp` | 未进前 20 | — |
| `json canvas mcp` | 未进前 20 | — |

> README 里 `obsidian` 出现 **8 次**、`json canvas` 出现 **7 次**，
> 默认搜索仍全部落榜——这就是「README 对默认搜索贡献为 0」的铁证。
