// npm install puppeteer
const puppeteer = require("puppeteer");
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// 创建文件夹
const fs = require("fs");
const path = require("path");

// 站点域名：默认通用域名；校园机构账号需要填写 lib-xxx.wqxuetang.com
var wq_domain = "wqbook.wqxuetang.com";

// 仅生成 PDF 模式：node WQBookDownloader.js --pdf-only [bid]
const PDF_ONLY = process.argv.includes("--pdf-only");

// PDF 开本：通过 --page-format 指定，默认按原书 185x260mm
// 可选：185x260（原书）、a4、a5、16k(185x260)、32k(130x184)、source（按图片像素/300DPI）
function getPageFormat() {
    const arg = process.argv.find((a) => a.startsWith("--page-format="));
    const value = (arg ? arg.split("=")[1] : "185x260").trim().toLowerCase();
    const formats = {
        "185x260": [185, 260],
        "16k": [185, 260],
        a4: [210, 297],
        a5: [148, 210],
        "32k": [130, 184],
    };
    if (value === "source") return null;
    if (formats[value]) return formats[value];
    console.warn(`未知开本 ${value}，使用默认 185x260mm`);
    return formats["185x260"];
}
const PAGE_FORMAT = getPageFormat();

// 保存登录状态
async function saveLoginState(page) {
    // 获取所有 cookies
    const cookies = await page.cookies();
    fs.writeFileSync("./cookies.json", JSON.stringify(cookies, null, 2));
    console.log("登录状态已保存");
}

// 下载封面图片（封面不在 .page-img-box 序列中，需单独获取）
// 优先从 initread 接口的 coverurl 获取（页面 DOM 中的 .book-cover 已被站点移除）
async function downloadCover(page, dir, bid) {
    // 封面可能是 JPEG 也可能是 PNG（OSS 原图返回 PNG），按实际格式决定扩展名
    const jpgPath = `${dir}/image0.jpg`;
    const pngPath = `${dir}/image0.png`;
    if (fs.existsSync(jpgPath) || fs.existsSync(pngPath)) {
        console.log("封面图片已存在，跳过");
        return;
    }

    // 1) 从服务端 initread 接口获取封面地址
    let src = null;
    if (bid) {
        const url = `https://${wq_domain}/v1/read/initread?bid=${bid}`;
        src = await page.evaluate(async (u) => {
            try {
                const r = await fetch(u, { credentials: "include" });
                const data = await r.json();
                return data?.data?.coverurl ?? null;
            } catch (e) {
                return null;
            }
        }, url);
    }

    // 2) 兜底：旧版页面 DOM 中的封面元素
    if (!src) {
        src = await page.$eval(".book-cover img", (el) => el.src).catch(() => null);
    }
    if (!src) {
        console.log("未找到封面地址（initread.coverurl 与 .book-cover 均不可用）");
        return;
    }
    // coverurl 通常带 !wqb 缩略图后缀（546x753），去掉后为原图（1438x1983）
    if (src.includes("!wqb")) {
        src = src.replace(/!wqb.*$/, "");
    }
    const https = require("https");
    await new Promise((resolve) => {
        https
            .get(src, (res) => {
                if (res.statusCode !== 200) {
                    res.resume();
                    console.log("封面下载失败，状态码:", res.statusCode);
                    resolve();
                    return;
                }
                const chunks = [];
                res.on("data", (c) => chunks.push(c));
                res.on("end", () => {
                    const buf = Buffer.concat(chunks);
                    const isPng = buf.slice(0, 8).toString("hex") === "89504e470d0a1a0a";
                    const finalPath = isPng ? pngPath : jpgPath;
                    fs.writeFileSync(finalPath, buf);
                    console.log(`封面图片已保存: ${finalPath} (${isPng ? "PNG" : "JPEG"}, ${buf.length} bytes)`);
                    resolve();
                });
            })
            .on("error", (e) => {
                console.log("封面下载失败:", e.message);
                resolve();
            });
    });
}

// 查询服务端阅读权益
async function checkReadingAccess(page, bid) {
    const url = `https://${wq_domain}/v1/read/initread?bid=${bid}`;
    const data = await page.evaluate(async (u) => {
        try {
            const r = await fetch(u, { credentials: "include" });
            return await r.json();
        } catch (e) {
            return null;
        }
    }, url);
    return data?.data ?? null;
}

// 加载登录状态
async function loadLoginState(page) {
    // 检查是否有保存的 cookies
    if (fs.existsSync("./cookies.json")) {
        const cookies = JSON.parse(fs.readFileSync("./cookies.json"));
        // expires:-1 表示会话 cookie；传给 setCookie 时省略该字段，避免被当作已过期
        const normalizedCookies = cookies.map((c) => {
            const item = { ...c };
            if (item.expires === -1) delete item.expires;
            return item;
        });
        await page.setCookie(...normalizedCookies);
        console.log("已加载 cookies");
        return true;
    }
    return false;
}

const readline = require("readline");

// 创建一个 readline 接口，用于等待用户输入
const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
});

// 等待用户确认
const waitForUserConfirmation = () => {
    return new Promise((resolve) => {
        rl.question("请完成后按下回车键继续...", () => {
            resolve();
        });
    });
};

const USERCONFIRMATION_BROWSER_OPTIONS = {
    headless: false,
    defaultViewport: null,
    args: ["--start-maximized"],
};

// 截图倍率：3 倍可将每页从 800x1103 提升到 2400x3309 像素
const SCREENSHOT_SCALE = 3;

const LAUNCH_USE_OLD_COOKIES = 0;
const LAUNCH_LOGIN = 1;
const LAUNCH_USE_NEW_COOKIES = 2;

var launchFlag = LAUNCH_USE_OLD_COOKIES;

// 从已有图片生成 PDF 并添加目录（供完整流程与 --pdf-only 共用）
async function buildPdfAndToc(bid, bookName, dir, forceRebuild = false) {
    const { PDFDocument } = require("pdf-lib");
    const { spawnSync } = require("child_process");

    const imagesDir = dir.startsWith(path.sep) || /^[A-Za-z]:/.test(dir) ? dir : path.join(__dirname, dir);
    const outputPdfPath = `${bid}_${bookName}.pdf`;
    const outputPdfPath2 = `${bid}_${bookName}_toc.pdf`;
    const catalogPath = path.join(imagesDir, "catalog.json");

    if (!fs.existsSync(catalogPath)) {
        console.error("目录文件不存在，无法添加目录:", catalogPath);
        return;
    }

    if (forceRebuild || !fs.existsSync(outputPdfPath)) {
        console.log("开始生成PDF...");
        const pdfDoc = await PDFDocument.create();
        const files = fs.readdirSync(imagesDir).filter((file) => /\.(png|jpe?g)$/i.test(file));
        files.sort((a, b) => {
            const numA = parseInt(a.match(/\d+/)[0], 10);
            const numB = parseInt(b.match(/\d+/)[0], 10);
            return numA - numB;
        });

        for (const file of files) {
            const filePath = path.join(imagesDir, file);
            const imageBytes = fs.readFileSync(filePath);
            const image = /\.jpe?g$/i.test(file)
                ? await pdfDoc.embedJpg(imageBytes)
                : await pdfDoc.embedPng(imageBytes);
            // 计算页面尺寸（pt）
            let pageWidth;
            let pageHeight;
            if (PAGE_FORMAT) {
                // 指定开本：毫米换算为 pt（1mm = 72/25.4 pt）
                pageWidth = (PAGE_FORMAT[0] / 25.4) * 72;
                pageHeight = (PAGE_FORMAT[1] / 25.4) * 72;
            } else {
                // source：按 300 DPI 换算，保留图片原始比例
                pageWidth = (image.width / 300) * 72;
                pageHeight = (image.height / 300) * 72;
            }
            const imagePage = pdfDoc.addPage([pageWidth, pageHeight]);
            // 图片等比缩放居中，避免变形；留白来自开本与图片比例的微小差异
            const scale = Math.min(pageWidth / image.width, pageHeight / image.height);
            const drawWidth = image.width * scale;
            const drawHeight = image.height * scale;
            imagePage.drawImage(image, {
                x: (pageWidth - drawWidth) / 2,
                y: (pageHeight - drawHeight) / 2,
                width: drawWidth,
                height: drawHeight,
            });
        }
        fs.writeFileSync(outputPdfPath, await pdfDoc.save());
        console.log(`成功生成 ${outputPdfPath}（${files.length} 页）`);
    } else {
        console.log("PDF 已存在，跳过生成基础 PDF");
    }

    const venvPython = path.join(__dirname, ".venv", "Scripts", "python.exe");
    const pythonExe = fs.existsSync(venvPython) ? venvPython : "python";
    const result = spawnSync(
        pythonExe,
        [path.join(__dirname, "add_toc.py"), outputPdfPath, catalogPath, outputPdfPath2],
        { cwd: __dirname, encoding: "utf8" }
    );
    if (result.error || result.status !== 0) {
        console.error("添加目录失败:", (result.stderr || result.error?.message || "").trim());
        return;
    }
    console.log(`最终 PDF 已生成: ${outputPdfPath2}`);
}

// --pdf-only：从已存在的图片目录直接生成 PDF
async function runPdfOnly() {
    console.log("=== 仅生成 PDF 模式（不启动浏览器、不下载图片）===");
    let dirs = fs
        .readdirSync(__dirname, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name.endsWith("_images"))
        .map((e) => e.name);
    if (dirs.length === 0) {
        console.error("未找到任何 *_images 图片目录，无法生成 PDF。");
        return;
    }

    // 若传入 bid 参数则按 bid 筛选
    const argBid = process.argv.find((a) => /^\d+$/.test(a));
    if (argBid) {
        dirs = dirs.filter((name) => name.startsWith(`${argBid}_`));
        if (dirs.length === 0) {
            console.error(`未找到 bid=${argBid} 对应的图片目录。`);
            return;
        }
    }

    if (dirs.length > 1) {
        console.log("检测到多个图片目录，请通过 bid 指定：node WQBookDownloader.js --pdf-only <bid>");
        dirs.forEach((d) => console.log("  -", d));
        return;
    }

    const dirName = dirs[0];
    const match = dirName.match(/^(\d+)_(.*)_images$/);
    if (!match) {
        console.error("目录名格式无法解析:", dirName);
        return;
    }
    const bid = match[1];
    const bookName = match[2];
    const imagesDir = path.join(__dirname, dirName);
    const images = fs
        .readdirSync(imagesDir)
        .filter((f) => /\.(png|jpe?g)$/i.test(f));
    console.log(`图片目录: ${dirName}，共 ${images.length} 张图片`);
    if (!fs.existsSync(path.join(imagesDir, "catalog.json"))) {
        console.error("缺少 catalog.json，无法添加目录。请先正常跑一次脚本生成目录文件。");
        return;
    }

    await buildPdfAndToc(bid, bookName, imagesDir, true);
}

(async () => {
    console.log("WARNING: 注意，本程序仅用于学习交流，禁止用于商业用途。");

    if (PDF_ONLY) {
        await runPdfOnly();
        rl.close();
        return;
    }

    let browser = undefined;
    let page = undefined;
    let bookName = undefined;

    // 校园机构账号需要填写机构域名，例如 lib-ustc.wqxuetang.com
    const domainAnswer = await new Promise((resolve) => {
        rl.question(
            `是否使用校园机构账号？回车跳过（默认 ${wq_domain}）；否则请输入机构域名，例如 lib-ustc.wqxuetang.com：`,
            (answer) => resolve(answer)
        );
    });
    if (domainAnswer.trim() !== "") {
        wq_domain = domainAnswer.trim();
    }
    console.log("使用域名: ", wq_domain);

    // 输入bid
    const bid = await new Promise((resolve) => {
        rl.question("请输入bid: ", (bid) => {
            resolve(bid);
        });
    });
    // const bid = '3251198';
    // console.log("注意这里为了方便测试，直接使用了一个bid: ", bid);
    // console.log("bid: ", bid);

    // -------------------------------------------
    // 截取网页图片
    // -------------------------------------------
    // 启动浏览器
    while (true) {
        const innerBrowser = await puppeteer.launch(
            launchFlag == LAUNCH_LOGIN ? USERCONFIRMATION_BROWSER_OPTIONS : undefined
        );
        const innerPage = await innerBrowser.newPage();

        // 设置用户代理
        await innerPage.setUserAgent(
            "Mozilla/5.0 (iPhone; CPU iPhone OS 14_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.0.3 Mobile/15E148 Safari/604.1"
        );

        if (launchFlag == LAUNCH_LOGIN) {
            // 设置视口大小，以确保能够完整显示登录页面
            await innerPage.setViewport({
                width: 375,
                height: 667,
            });
            await innerPage.goto(`https://${wq_domain}/deep/m/read/pdf?bid=${bid}`);

            // 自动化操作
            // console.log("请点击右上角书签，完成登录操作。");
            // 等待 class=".e_tip" 元素出现并点击（点击屏幕中央出现的指导页）
            const eTipSelector = ".e_tip";
            await innerPage.waitForSelector(eTipSelector, { visible: true });
            await innerPage.click(eTipSelector);
            await sleep(200);

            // 点击书签按钮 .page-m-mark
            await innerPage.waitForSelector(".page-m-mark", { visible: true });
            await innerPage.click(".page-m-mark");
            console.log("点击书签按钮成功");
            await sleep(200);

            // 查找所有 .fui-button 的元素
            await innerPage.evaluate(() => {
                const buttons = document.querySelectorAll(".fui-button");
                for (let button of buttons) {
                    const text = button.innerText;
                    if (text === "确定") {
                        button.click();
                        break;
                    }
                }
            });
            console.log("点击确定按钮成功");

            console.log("等待用户手动登录完成...");

            // 循环检测页面，如果跳转回来了，说明登录成功
            while (true) {
                await sleep(2000);
                const url = innerPage.url();
                if (url.startsWith(`https://${wq_domain}/deep/m/read/pdf`)) {
                    break;
                }
            }

            // 保存登录状态
            await saveLoginState(innerPage);
            console.log("登录状态已保存!");
            launchFlag = LAUNCH_USE_NEW_COOKIES;
            console.log("关闭浏览器...");
            await innerBrowser.close();
            continue;
        } else {
            // 设置视口与高像素倍率，确保截图清晰（2400x3309 每页）
            await innerPage.setViewport({
                width: 1200 * 2,
                height: 2000 * 2,
                deviceScaleFactor: SCREENSHOT_SCALE,
            });
            // 加载登录状态
            const cookiesLoaded = await loadLoginState(innerPage);

            if (!cookiesLoaded) {
                console.log("未加载登录状态，等待用户手动登录...");
                launchFlag = LAUNCH_LOGIN;
                innerBrowser.close();
                continue;
            }

            // 访问目标网页
            await innerPage.goto(`https://${wq_domain}/deep/m/read/pdf?bid=${bid}`);
            console.log("访问目标网页成功");

            let answer = "y";
            if (launchFlag == LAUNCH_USE_OLD_COOKIES) {
                answer = await new Promise((resolve) => {
                    rl.question("是否使用本地cookies登录？（如果间隔超过15min，建议重新登录）(y/n)", (answer) => {
                        resolve(answer);
                    });
                });
                if (answer !== "n") {
                    console.log("检查是否存在可用的cookies...");
                }
            } else {
                console.log("检查是否存在可用的cookies...");
            }

            if (answer === "n") {
                console.log("不使用本地cookies登录，等待用户手动登录...");
                launchFlag = LAUNCH_LOGIN;
                innerBrowser.close();
                continue;
            } else {
                console.log("已加载完整登录状态!");
                browser = innerBrowser;
                page = innerPage;
            }
        }
        break;
    }
    // 等待 class=".e_tip" 元素出现并点击（点击屏幕中央出现的指导页）
    const eTipSelector = ".e_tip";
    await page.waitForSelector(eTipSelector, { visible: true });
    await page.click(eTipSelector);
    console.log("点击 e_tip 元素成功");

    // 等待 class=".perc" 元素出现并获取页码字符串
    await page.waitForSelector(".perc", { visible: true });
    await sleep(2000);
    const pageNumStr = await page.$eval(".perc", (el) => el.getElementsByTagName("span")[0].innerText);
    console.log("页码字符串: ", pageNumStr);
    var totalPageNum = parseInt(pageNumStr.split("/")[1]);
    console.log("总页数: ", totalPageNum);
    if (totalPageNum == 0) {
        console.log("总页数为 0，退出程序");
        await innerBrowser.close();
        return;
    }

    // 获取书名 .e_title 元素里的 span 元素的文本
    bookName = await page.$eval(".e_title", (el) => el.getElementsByTagName("span")[0].innerText);
    console.log("书名: ", bookName);

    // 创建图片文件夹
    const dir = `./${bid}_${bookName}_images`;
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir);
    }

    // 下载封面（目录第一项即"封面"，但页面容器序列中并不包含它）
    await downloadCover(page, dir, bid);

    // 查询服务端权益：canread=0 表示当前会话无阅读权限
    const access = await checkReadingAccess(page, bid);
    if (access) {
        console.log(
            `服务端权益：canread=${access.canread}，可读页数=${access.canreadpages}/${access.pages}，uid=${access.uid ?? "null"}`
        );
        if (access.canread === 0) {
            console.log(
                "当前登录态未获得阅读授权。请重新登录购书账号（运行时对 cookies 提示输入 n），确认账号与购书账号一致。"
            );
        }
    }

    // totalPageNum = 1; // 测试用

    // 站点已改用 .page-img-box + index 属性；保留旧选择器兼容
    async function findPageElement(pageNum) {
        const legacy = await page.$(`#pageImgBox${pageNum}`);
        if (legacy) return legacy;

        const handle = await page.evaluateHandle((num) => {
            const boxes = [...document.querySelectorAll(".page-img-box")];
            return (
                boxes.find((b) => b.getAttribute("index") === String(num)) ||
                boxes[num - 1] ||
                null
            );
        }, pageNum);
        return handle.asElement();
    }

    // 提前识别试读权限，避免误报为登录失效
    const accessInfo = await page.evaluate(() => ({
        trial:
            document.body.innerText.includes("试读已结束") ||
            document.body.innerText.includes("购买此电子书"),
        renderedPages: document.querySelectorAll(".page-img-box").length,
    }));
    if (accessInfo.renderedPages > 0 && accessInfo.renderedPages < totalPageNum) {
        console.log(
            `警告：当前页面仅渲染 ${accessInfo.renderedPages}/${totalPageNum} 页，通常是试读权限或账号/域名不匹配。`
        );
        console.log(
            "若您已购买，请确认：1) 登录的是购书账号；2) 校园机构账号需输入机构域名；3) 可重新登录后再试。"
        );
    }

    // 截图单页：返回 true 表示成功落盘。第 1 页是封面占位，直接视为完成。
    async function capturePage(pageNum) {
        if (pageNum === 1) return true; // 封面由 image0 提供

        const element = await findPageElement(pageNum);
        if (!element) {
            console.log(`第 ${pageNum} 页未找到容器元素`);
            return false;
        }
        await element.evaluate((e) =>
            e.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" })
        );

        let loaded = false;
        for (let attempt = 0; attempt < 60; attempt++) {
            const status = await element.evaluate((e) => {
                const imgs = [...e.querySelectorAll(".plg img")];
                return {
                    legacy: !!e.querySelector("uni-view uni-image img, uni-image"),
                    loaded:
                        imgs.length >= 6 &&
                        imgs.every((img) => img.complete && img.naturalWidth > 0),
                };
            });
            loaded = status.loaded || status.legacy;
            if (loaded) break;
            if (attempt > 0 && attempt % 10 === 0) {
                await page.evaluate((n) => {
                    const el = document.querySelector(`.page-img-box[index="${n}"]`);
                    if (el) {
                        el.scrollIntoView({ block: "start" });
                        el.scrollIntoView({ block: "center" });
                    }
                }, pageNum);
            }
            await sleep(500);
        }
        if (!loaded) return false;

        await sleep(1200);
        await element.screenshot({ path: `${dir}/image${pageNum}.png` });
        return true;
    }

    // 列出 2..totalPageNum 中尚未落盘的页码
    function missingPages() {
        const missing = [];
        for (let n = 2; n <= totalPageNum; n++) {
            if (!fs.existsSync(`${dir}/image${n}.png`)) missing.push(n);
        }
        return missing;
    }

    const MAX_RETRY_ROUNDS = 5;
    let missing = missingPages();
    let round = 0;
    while (missing.length > 0 && round < MAX_RETRY_ROUNDS) {
        round++;
        console.log(`\n=== 第 ${round} 轮截图：待下载 ${missing.length} 页 ===`);
        for (const pageNum of missing) {
            // 单页异常（加载超时/容器缺失）只跳过该页，不影响其它页继续下载
            const ok = await capturePage(pageNum);
            if (ok) {
                console.log(`第 ${pageNum} 页截图保存成功`);
            } else {
                console.log(`第 ${pageNum} 页本轮异常，已跳过，将在后续轮次重试`);
            }
        }
        // 本轮所有页都过一遍后，以磁盘实际文件重新统计缺页，再进入下一轮
        missing = missingPages();
        if (missing.length > 0 && round < MAX_RETRY_ROUNDS) {
            console.log(`本轮结束后仍缺 ${missing.length} 页（${missing.join(",")}），稍后自动重试...`);
            await sleep(2000);
        }
    }

    if (missing.length > 0) {
        console.error(`\n经过 ${MAX_RETRY_ROUNDS} 轮重试仍缺少 ${missing.length} 页：${missing.join(",")}`);
        console.error("为避免使用不完整图片生成 PDF，已中止。请检查登录状态/网络后重新运行（已下载的页会自动跳过）。");
        await browser.close();
        rl.close();
        return;
    }
    console.log(`\n全部 ${totalPageNum} 页图片已就绪，开始生成 PDF。`);

    // 读取电子书的目录文件
    // https://wqbook.wqxuetang.com/deep/book/v1/catatree?bid=${bid}
    // 检测是否存在目录文件
    if (fs.existsSync(`${dir}/catalog.json`)) {
        console.log("目录文件已存在，跳过下载目录文件步骤");
    } else {
        console.log("下载目录文件...");
        const catalogUrl = `https://${wq_domain}/deep/book/v1/catatree?bid=${bid}`;
        const response = await page.goto(catalogUrl);
        const catalogData = await response.json();

        // 保存目录数据到文件
        const catalogPath = `${dir}/catalog.json`;
        fs.writeFileSync(catalogPath, JSON.stringify(catalogData, null, 2));
        console.log("目录数据已保存到: ", catalogPath);
    }
    // 关闭浏览器
    await browser.close();

    // -------------------------------------------
    // 将图片合成PDF并添加目录
    // -------------------------------------------
    await buildPdfAndToc(bid, bookName, dir, false);

    // 关闭 readline 接口
    rl.close();
})();
