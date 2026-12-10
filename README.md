# WQBookDownloader

WQBookDownloader 项目旨在自动化下载文泉书局的***已付费电子书***内容，并将其生成为 PDF 文件，附带目录。

不是破解！不是破解！不是破解！你还是要付费的！只不过这里制裁了一下文泉书局费尽心思不让下载PDF的sb行为。

**注意：本程序仅用于学习交流，禁止用于商业用途。**

> #### 如果您使用个人账户
>
> 请确保您购买了该电子书，否则只能下载前 30 页的预览内容，无法下载完整电子书。
>
> #### 如果您使用校园机构账户，并且能够在网页端查看到完整电子书
>
> 请查看您网页的 URL 是否具有学校特定的域名前缀，例如：`lib-xxx.wqxuetang.com`。
>
> 运行时在"是否使用校园机构账号"提示处输入该完整机构域名即可，无需再手动修改 JS 文件中的硬编码 URL。
>
> 详细信息可查看 @RessMatthew 提供的信息 [issue #1](https://github.com/Qalxry/WQBookDownloader/issues/1) 。
>
> 再次声明：下载的PDF文件仅供您个人学习使用，请勿将下载的PDF进行传播，以免造成侵权行为。

## 目录

- [项目介绍](#项目介绍)
- [安装依赖](#安装依赖)
- [使用说明](#使用说明)
  - [准备工作](#准备工作)
  - [运行步骤](#运行步骤)
  - [仅生成 PDF](#仅生成-pdf)
  - [PDF 开本](#pdf-开本)
  - [PDF 体积与画质](#pdf-体积与画质)

## 项目介绍

该项目包含两个主要文件：

- `WQBookDownloader.js`: 使用 Puppeteer 库进行网页自动化操作，下载图片并生成基础的 PDF 文件。
- `add_toc.py`: 使用 PyMuPDF 库为生成的 PDF 文件添加目录。

## 安装依赖

在运行本项目前，你需要安装一些依赖项。确保你已经安装了 [Node.js](https://nodejs.org/) 和 [Python](https://www.python.org/)，以及谷歌浏览器（Chrome）。

> 如果您没有安装 Chrome ，希望使用 Edge ，可以参考 @June-Lang 提供的解决方案：[issue #2](https://github.com/Qalxry/WQBookDownloader/issues/2)。

1. 克隆本仓库：

   ```bash
   git clone https://github.com/lei40251/WQBookDownloader.git
   cd WQBookDownloader
   ```

2. 安装 Node.js 依赖：

   ```bash
   npm install puppeteer pdf-lib
   ```

   如果 `npm install` 卡在 `sill idealTree buildDeps` 不动，可以尝试使用淘宝镜像安装依赖，或者科学上网。

   ```bash
   npm install puppeteer pdf-lib --registry=https://registry.npmmirror.com
   ```

3. 安装 Python 依赖（用于给 PDF 添加目录）：

   ```bash
   pip install pymupdf
   ```

   脚本会优先使用项目内的 `.venv\Scripts\python.exe`；若不存在则回退到系统 `python`。也可自行创建：

   ```bash
   uv venv --python <你的Python解释器路径>
   uv pip install pymupdf
   ```

## 使用说明

### 准备工作

1. 获取要下载的电子书的 `bid`，你可以从目标网站的 URL 中找到该参数。

例如：

![alt text](./asserts/711a88fad7b6aa2d7c47ebc508efcad0.png)

### 运行步骤

1. **执行 JavaScript 程序**

   运行以下命令启动 `WQBookDownloader.js` 脚本：

   ```bash
   node WQBookDownloader.js
   ```

   运行后，会提示你输入 `bid`：

   ```
   请输入bid:
   ```

   输入 `bid` 后，请按以下步骤操作：

   - 首先询问是否使用校园机构账号。个人账号直接回车跳过；校园机构账号需输入机构域名（如 `lib-ustc.wqxuetang.com`），否则只能读取试读内容。
   - 如果是初次运行，程序会使浏览器打开，并提示你手动完成登录操作，然后保存登录状态到 `cookies.json`。
   - 如果之前已经保存了登录状态，程序会自动加载，并询问是否使用本地 cookies；若提示只有试读权限，输入 `n` 重新登录购书账号。
   - 登录完成后，程序会打印服务端权益信息（`canread` / `canreadpages`）。`canread=1` 表示已识别购书权益；`canread=0` 表示仅能试读前 30 页。
   - 程序自动截图每一页内容并保存到 `<bid>_<书名>_images` 文件夹，同时单独下载封面（`image0.jpg`）和目录文件（`catalog.json`），最后合成 PDF 并添加目录。

   > 脚本已适配当前页面结构（`.page-img-box` 容器 + 高清分片图片），并保留对旧版 `#pageImgBoxN` 的兼容。

2. **生成初步的 PDF**

   - 程序会将截图保存为 PNG 格式，并生成一个初步的 PDF 文件（未包含目录）。

3. **添加目录**

   生成初步 PDF 文件后，程序会自动运行 `add_toc.py` 脚本，为 PDF 文件添加目录。你也可以手动运行以下命令：

   ```bash
   python add_toc.py "./<bid>_<bookName>.pdf" "./<bid>_<bookName>_images/catalog.json" "./<bid>_<bookName>_toc.pdf"
   ```

   - `<bid>`: 你输入的 bid。
   - `<bookName>`: 自动获取的书名。

4. **查看结果**

   最终的 PDF 文件会带有目录，并保存在当前目录下：

   ```
   ./<bid>_<bookName>_toc.pdf
   ```

### 仅生成 PDF

如果图片已经下载完成，无需重新登录和截图，可直接用已有图片生成 PDF（含封面和目录）：

```bash
node WQBookDownloader.js --pdf-only
```

若目录下存在多个 bid 的图片文件夹，可指定 bid：

```bash
node WQBookDownloader.js --pdf-only <bid>
```

该模式会跳过浏览器启动与下载步骤，读取对应的 `<bid>_<书名>_images` 文件夹，重新合成 PDF 并添加目录。每次运行都会重新生成 PDF，因此图片有更新时直接运行即可。执行时需保证同目录下存在 `catalog.json` 与 Python 依赖。

输出两个文件：`<bid>_<bookName>.pdf` 为基础版，`<bid>_<bookName>_toc.pdf` 为带目录的最终版。

### PDF 开本

默认按原书开本 **185×260mm** 生成。可通过 `--page-format` 指定其它开本，图片会等比缩放居中，不会变形：

```bash
node WQBookDownloader.js --pdf-only --page-format=a4
```

可选值：

| 参数 | 开本（mm） | 说明 |
| --- | --- | --- |
| `185x260`（默认） | 185 × 260 | 原书开本 |
| `16k` | 185 × 260 | 16 开，同原书 |
| `a4` | 210 × 297 | A4 |
| `a5` | 148 × 210 | A5 |
| `32k` | 130 × 184 | 32 开 |
| `source` | — | 按图片像素 / 300 DPI 换算，保留原始比例 |

该参数对完整下载流程和 `--pdf-only` 模式均生效。开本与图片比例不同时会出现少量留白，属正常现象。

> 截图默认以 3 倍分辨率采集（每页约 2400×3309 像素），以保证清晰度。如需降低体积可修改脚本顶部的 `SCREENSHOT_SCALE`。已下载的旧图不会自动重下，如需切换到高清版请删除对应图片目录后重新运行。

### PDF 体积与画质

截图为 PNG 格式，直接嵌入 PDF 会导致体积很大（204 页约 520 MB，平均 2.6 MB/页）。生成 PDF 时会统一转为 JPEG 压缩，默认质量 85，体积降至约 139 MB，文字清晰度基本无损。

通过 `--quality` 调整压缩质量（1–100）：

```bash
node WQBookDownloader.js --pdf-only --quality=60
```

各档质量实测结果（204 页、185×260 开本，同一本书）：

| 质量 | 实测体积 | 平均每页 | PSNR | 画质 |
| --- | --- | --- | --- | --- |
| 85（默认） | 139 MB | 688 KB | 44.5 dB | 与原图难以区分 |
| 80 | 122 MB | 611 KB | 43.1 dB | 肉眼无差别 |
| 75 | 112 MB | 552 KB | 42.0 dB | 肉眼无差别 |
| 60 | 92 MB | 455 KB | 39.9 dB | 2 倍放大后仅见极轻微差异 |
| 50 | 84 MB | 415 KB | 38.9 dB | 正常阅读无感 |
| 40（估算） | 75 MB | 374 KB | 37.9 dB | 细笔画周围出现轻微灰雾 |

PSNR 为与原 PNG 逐页比对所得（取 4 个采样页平均），数值越高越接近原图；40 dB 以上通常肉眼难以分辨。

结论：体积收益在 85→60 之间最明显（省 47 MB，约 34%）；60→50 仅再省 8 MB，收益递减。**日常阅读推荐 60，需要打印或长期存档用默认 85。**

`--quality` 与 `--page-format` 可组合使用，例如 `--pdf-only --page-format=a4 --quality=80`。

> 压缩由 `make_pdf.py` 完成（依赖 PyMuPDF），需在 `.venv` 或系统 Python 中安装 `pymupdf`。该脚本同时处理开本与目录，无需再单独运行 `add_toc.py`。

## 注意事项

- 本程序仅用于个人学习和交流，禁止用于商业用途。
- 如果出现任何问题，可以在 Github 仓库中提交 issue，共同讨论解决方案。不过大概率本人没时间维护这个随便写的项目 🥹

您现在已经完成了基本的设置，并了解了如何使用 WQBookDownloader 项目。希望这个项目对您的学习有所帮助！如果有任何问题或建议，请随时联系我。
