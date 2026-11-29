# 首页 Projects 自动同步

这个脚本由 GitHub Actions（`.github/workflows/project-sync.yml`）自动运行，用来更新首页 Projects 里每个项目的这三样：

- **名字**：跟对应仓库的名字走（只对 `config.json` 里写了 `"title": "repo"` 的项目生效），会自动加空格，比如 KeroLock → Kero Lock。仓库改名后，网站上的名字也会跟着变。
- **链接**：跟仓库 About 里填的 **Website** 走。只有新网址能正常打开、截图成功时才会换。
- **截图**：打开网站重新截一张 1600×1000（16:10，和首页卡片比例一样），和现在的截图比较，明显不一样才会换。

简介、分类、置顶和顺序都不会动，这些还是在后台改。

## 什么时候跑

| 触发方式 | 做什么 |
|---|---|
| 每天美东 8:23 | 每个项目都检查名字；只给 36 小时内有 push 的仓库重新截图 |
| 每周一 | 所有项目都重新截图 |
| 手动：GitHub → Actions → **Project sync** → Run workflow | 所有项目都重新截图；勾选 `dry_run` 就只预演 |
| 在非 main 分支改这个文件夹 | 自动预演，不写网站 |

每次运行的结果在 Actions 页面的 Summary 里，有一张表。截图在 Artifacts 的 `project-screenshots` 里，`<id>.webp` 是新截的，`<id>.before.*` 是原来的。

## 加新项目

1. 在后台照常添加项目。
2. 如果项目链接就是某个仓库的 Website，或者链接本身就是 GitHub 仓库地址，会自动认出对应的仓库，不用做别的。
3. 认不出来、或者想让名字跟仓库走，就在 `config.json` 的 `projects` 里加一条，key 是项目 id：

```json
"项目 id": {
  "repo": "Jkeroromk/仓库名",
  "title": "repo"
}
```

可选字段：

- `title`：写 `"repo"` 就跟仓库名走；写其他文字就固定用这个名字；不写就不改名字。
- `url`：指定截图用的网址，不用仓库的 Website。
- `image`：不截图，改用这个文件夹里的图片，比如 `"images/kero-office.webp"`。适合要登录才能看的 app，图片文件变了才会换。
- `waitMs`：打开页面后再等多少毫秒才截图，适合有加载动画或 3D 的页面。默认 4000。
- `clicks`：截图前要依次点击的 CSS 选择器，比如 `["button.enter"]`。
- `keepLink: true`：截图照常更新，但链接不跟仓库的 Website 走。
- `skip: true`：这个项目完全不处理。
- `"repo": null`：不对应任何仓库，只按现在的链接截图。

## 截不了图的情况

下面这些情况会跳过，截图和链接都保持原样，并在报告里写明原因：

- 网站返回 4xx 或 5xx。
- 跳到了 Vercel 登录页。只能内部访问的 preview 链接都是这种情况。
- 截出来几乎是纯色。

私有仓库读不到（Actions 自带的 token 只能读公开仓库），对应的项目只按现在的链接截图。

## 安全

网站接口 `/api/project-sync` 不用密码或 secret。它用 GitHub OIDC 验证请求确实来自本仓库 **main 分支**上的这个 workflow，具体见 `lib/github-oidc.ts`。所以：

- 别的仓库、fork 来的 PR、功能分支上的运行，都写不了网站。
- 这个接口只能改 title、link、image 这三个字段。
