# Sharp 跨平台部署问题与解决方案（经验沉淀）

> 适用场景：Next.js 项目（尤其是 Next.js 16+，默认 Turbopack 构建）在 Windows / macOS / Linux 上构建 `output: "standalone"` 产物，部署到 Ubuntu（或任何 Linux）服务器后，sharp 报"找不到模块"。
>
> 本文档来自「1.1 爆款裂变（独立版）」项目的实际踩坑与修复过程（2026-06），所有结论均经过实测验证，可直接照搬到其他项目。

---

## 一、问题现象

部署到 Ubuntu 后，调用图片相关接口时服务端报错，典型报错有两种形态：

**形态 A（带一串哈希，最迷惑人）：**

```text
Error: Cannot find module 'sharp-20c6a5da84e2135f'
Require stack:
- .next/server/chunks/[externals]_sharp_xxxx._.js
- ...
```

**形态 B（sharp 官方报错）：**

```text
Error: Could not load the "sharp" module using the linux-x64 runtime
Possible solutions:
- Add "@img/sharp-linux-x64" to your dependencies
- Run "npm install" in a Linux environment ...
```

迷惑性极强的几个特征：

- 本地（Windows/macOS）开发和构建完全正常，一上 Ubuntu 就炸；
- 在服务器上手动 `npm install sharp` **没有任何用**（形态 A 时运行时找的是哈希名，不是 `sharp`）；
- 换到 Linux 机器上构建再部署到另一台 Linux，**同样会炸**（原因见下文，软链指向构建机的绝对路径）；
- 反复怀疑"是不是 sharp 版本不对 / Ubuntu 不支持这个版本"，但其实版本从头到尾都是对的。

---

## 二、根因分析（两个独立的问题叠加）

### 根因 1：Next.js 16 Turbopack 的哈希外部模块 Bug（形态 A 的根源）

这是 Next.js 16 Turbopack 的**已知 Bug**，官方 issue：

- [vercel/next.js#89037](https://github.com/vercel/next.js/issues/89037) — Turbopack 产出 `require("jsdom-<hash>")` 导致 standalone/Docker 崩溃
- [vercel/next.js#87737](https://github.com/vercel/next.js/issues/87737) — 哈希外部模块名与实际安装的包名不匹配
- [vercel/next.js#88844](https://github.com/vercel/next.js/issues/88844) — standalone 产物遗漏 serverExternalPackages
- [vercel/next.js#89851](https://github.com/vercel/next.js/issues/89851) — `.next/node_modules` 下的相对软链在 Docker 多阶段构建中失效

机制拆解：

1. sharp 在 Next.js 默认的 `serverExternalPackages` 列表里（不打包进 bundle，运行时 `require`）；
2. Turbopack 构建时不输出 `require("sharp")`，而是输出**带内容哈希的模块名**：

   ```js
   // <distDir>/server/chunks/[externals]_sharp_xxxx._.js
   module.exports=[6971,(e,a,r)=>{a.exports=e.x("sharp-20c6a5da84e2135f",()=>require("sharp-20c6a5da84e2135f"))}];
   ```

3. 为了让这个哈希名能被 Node 解析，Turbopack 在 `<distDir>/node_modules/` 下创建一个**软链**（Windows 上是 Junction）：

   ```text
   .next-build/node_modules/sharp-20c6a5da84e2135f  →  D:\<项目绝对路径>\node_modules\sharp
   ```

4. 这个软链有两个致命缺陷：
   - **指向构建机的绝对路径**，换任何机器/目录都会断；
   - **zip 格式不会可靠保存软链**，打包传输后这个条目直接丢失或变成空目录。

5. 于是部署到 Ubuntu 后：`Cannot find module 'sharp-20c6a5da84e2135f'`。服务器上装 `sharp` 没用，因为运行时要的名字是 `sharp-20c6a5da84e2135f`。

> 注意：这个 Bug 不只影响 sharp，**任何 serverExternalPackages 里被运行时 require 的原生/外部包**（pino、jsdom、prisma、require-in-the-middle 等）都会中招，报错形态都是 `包名-<16位哈希>`。

### 根因 2：sharp 原生二进制的平台绑定（形态 B 的根源）

sharp 不是纯 JS 库，底层是 C++ 的 libvips。npm 把各平台的预编译二进制拆成了 `optionalDependencies`，**安装时只下载与"当前安装机器"匹配的那一份**：

| 运行平台 | 必须存在的二进制包 |
|---|---|
| Windows x64 | `@img/sharp-win32-x64` |
| **Ubuntu / Debian x64 (glibc)** | **`@img/sharp-linux-x64` + `@img/sharp-libvips-linux-x64`** |
| Alpine x64 (musl) | `@img/sharp-linuxmusl-x64` + `@img/sharp-libvips-linuxmusl-x64` |
| macOS Apple Silicon | `@img/sharp-darwin-arm64` |

在 Windows 上 `npm install` → 只有 `@img/sharp-win32-x64`。`next build` 的依赖跟踪（NFT）只会把构建机上**实际存在**的二进制复制进 standalone 产物。所以 Windows 构建出来的包里**压根没有 Linux 版二进制**，到 Ubuntu 上 sharp 自然加载失败。

sharp 官方文档对此有明确说明（[Cross-platform 章节](https://sharp.pixelplumbing.com/install/#cross-platform)）："在 A 平台 install、到 B 平台 use，是不支持的"，需要显式跨平台安装。

### 顺带澄清两个常见误判

- **"是不是 sharp 版本有特殊指向性/Ubuntu 不支持这个版本？"** —— 不是。`sharp@0.34.x` 的 Linux 要求只有：glibc ≥ 2.26（Ubuntu 18.04+ 全满足）、Node ≥ 18.17。版本号只要 `sharp` 与 `@img/sharp-linux-x64` 一致、且 `@img/sharp-libvips-linux-x64` 符合 sharp 声明的版本（npm 会自动对齐）即可。
- **"要不要换掉 sharp？"** —— 不需要。sharp 是 Node 生态图像处理的事实标准；替代品 jimp 是纯 JS 但不支持 WebP 编码且性能差一个量级，wasm 版 sharp 速度慢数倍。问题从来不在 sharp 本身，在构建/打包链路。

---

## 三、解决方案

### 总体思路

| 问题 | 对策 |
|---|---|
| Turbopack 哈希别名 + 软链 | 生产构建改用 webpack：`next build --webpack`，输出普通 `require("sharp")` |
| 产物缺 Linux 二进制 | 打包脚本用 npm 官方跨平台标志拉取 Linux 二进制注入产物：`npm install sharp --os=linux --cpu=x64 --libc=glibc` |
| 防止以后再翻车 | 打包脚本内置**强制校验**：产物中存在软链 / 哈希化模块名 / 缺 Linux 二进制 → 直接构建失败，绝不产出坏包 |

### 步骤 1：生产构建切到 webpack

`package.json`：

```json
{
  "scripts": {
    "dev": "next dev --webpack",
    "build": "next build --webpack",
    "build:linux": "node scripts/build-standalone-linux.mjs"
  }
}
```

> 切到 webpack 后，server 产物中对 sharp 的引用变回普通 `require("sharp")`，由 Node 标准模块解析机制从 `standalone/node_modules/sharp`（真实目录拷贝，非软链）加载。这是多个官方 issue 中被确认有效的 workaround。
>
> 如果将来 Turbopack 修复了该 Bug（关注上面几个 issue 的状态），可再评估切回。

### 步骤 2：一键打包脚本

核心脚本 `scripts/build-standalone-linux.mjs`（完整实现见本项目该文件），流程：

1. 清理 distDir，执行 `npx next build --webpack`；
2. 复制 `public/`、`<distDir>/static/`、`.env.local`（→ `.env`）进 standalone；
3. **注入 Linux 二进制**（关键步骤，sharp 官方推荐做法）：

   ```bash
   # 在临时目录执行，版本号自动读取本地 node_modules/sharp/package.json，保证永不错配
   npm install sharp@<version> --os=linux --cpu=x64 --libc=glibc --no-save --ignore-scripts
   # 然后把临时目录中 node_modules/@img/ 下的 *linux* 包复制进 standalone/node_modules/@img/
   ```

4. 删除产物中的 win32 / darwin 二进制（减小体积）；
5. **强制校验**（任何一项不过 → 构建失败退出）：
   - 递归扫描 standalone，不允许存在任何软链/Junction；
   - 扫描 `server/` 下所有 js，不允许出现 `require("sharp-<16位哈希>")` 这种 Turbopack 产物特征；
   - 必须存在：`node_modules/sharp/lib/index.js`、`@img/sharp-linux-x64/lib/sharp-linux-x64.node`、`@img/sharp-libvips-linux-x64/lib/libvips-cpp.so.*`；
6. 用 `tar -a -cf xxx.zip`（bsdtar，Win10+/macOS/Linux 自带）打 zip。

### 步骤 3：Ubuntu 部署（运维侧）

```bash
unzip baokuan-liebian-linux-x64.zip -d /opt/<app>
cd /opt/<app>
node server.js          # 默认 3000 端口，要求 Node >= 18.17
# 生产用 pm2 守护
pm2 start server.js --name <app>
```

**铁律：服务器上不需要、也不应该执行 `npm install`。** 产物是自包含的；在服务器上 install 反而可能引入版本不一致。

---

## 四、验证清单（每次改造后照此核对）

| # | 检查项 | 命令/方法 | 期望结果 |
|---|---|---|---|
| 1 | server 产物无哈希化 sharp | `rg -o "require\(.sharp[^)]*\)" <standalone>/<distDir>/server` | 只有 `require("sharp")` |
| 2 | 产物无软链 | 递归 `lstat` 检查（脚本已内置） | 0 个软链 |
| 3 | Linux 二进制齐全 | 查看 zip 内容 | 含 `sharp-linux-x64.node` 和 `libvips-cpp.so.*` |
| 4 | 版本对齐 | `node_modules/sharp` 与 `@img/sharp-linux-x64` 的 version | 完全一致 |
| 5 | 冒烟启动 | 解压 zip 到全新目录 `node server.js` | 正常启动、首页 200 |
| 6 | Linux 真机验证 | Ubuntu 上调用走 sharp 的接口（上传大图） | 不再报 sharp 相关错误 |

> 第 5 项在 Windows 上也能做（首页不走 sharp）；第 6 项需要真实 Linux 环境（服务器/WSL/Docker）。

---

## 五、踩坑记录（同样会坑到其他项目）

1. **`fs.cpSync` 在 Windows 中文路径下崩溃**：Node 24.14 在含中文的项目路径下调用 `fs.cpSync` 会直接 native crash（退出码 `0xC0000409`，无任何 JS 报错）。打包脚本中改用 `readdirSync + copyFileSync` 自实现递归复制即可（`copyFileSync` 不受影响）。
2. **旧的坏 zip 要立刻销毁**：修复前打出的 zip（内含失效 Junction）如果还留在交付目录，运维很容易拿错再部署一次。改造完成后第一件事是删掉/标记所有旧产物。
3. **PowerShell 的 `Compress-Archive` 与软链**：不要指望 zip 工具"顺便"处理软链——不同工具行为不一（跳过/报错/打成空目录），唯一可靠的做法是**保证产物里根本没有软链**（脚本校验兜底）。
4. **`--os/--cpu/--libc` 需要 npm ≥ 9.6**：这是 npm 官方支持的跨平台安装标志，老版本 npm 不认识，会静默装成本机平台。脚本里加了"装完检查 `@img/sharp-linux-x64` 是否存在"的校验来兜底。
5. **不止 sharp**：项目里如果还有其他原生依赖（如 `bcrypt`、`canvas`、`better-sqlite3`）或 serverExternalPackages 运行时依赖，同样适用本文方案——webpack 构建 + 按平台注入二进制 + 产物校验。
6. **更省事的替代路线（如果条件允许）**：在与目标环境一致的 Linux 上构建（CI / Docker / WSL），从根上避免跨平台注入。本方案是"只有 Windows 构建机"约束下的最优解；如果团队后续上了 Linux CI，打包脚本中"注入二进制"一步会自动变成 no-op 校验，不冲突。

---

## 六、关键文件索引（本项目）

| 文件 | 作用 |
|---|---|
| `scripts/build-standalone-linux.mjs` | 一键打包脚本（构建 + 注入 + 校验 + zip），可整体复制到其他项目微调使用 |
| `package.json` → `build:linux` | 打包入口：`npm run build:linux` |
| `next.config.ts` | `output: "standalone"`；支持 `NEXT_BUILD_DIST_DIR` 环境变量切换 distDir（应对目录被杀毒/索引器锁住） |
| `dist/baokuan-liebian-linux-x64.zip` | 最终交付产物，解压即运行 |
| `src/server/gptSizeCompute.ts`、`src/server/imageValidation.ts` | 项目中仅有的两处 sharp 使用点（读图片尺寸、压缩大图为 WebP） |
