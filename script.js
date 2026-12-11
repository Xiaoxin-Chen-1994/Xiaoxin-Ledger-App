// Data structure: 
// profiles/{userId} // accessible to all
//   - email: string

// users/{userId} // accessible only to the current user
//   - profile
//       email: string
//       language: string
//       homeImages: string
//       fontsize: string
//   - households: [repoId]   // membership links

//   - defaults
//       /expense
//          repoId: string
//          categoryId: string
//          collectionId: string
//          accountId: string
//          personId: string
//       /income
//          repoId: string
//          categoryId: string
//          collectionId: string
//          accountId: string
//          personId: string
//       /transfer
//          fromAccountId: string
//          toAccountId: string
//          personId: string

// households/{repoId} // accessible to all users in the current household
//   - name: string
//   - members: [userId]           // array of user IDs

//   accounts (subcollection)
//     accounts/{accountId}
//       name: string
//       type: string ("cash" | "bank" | "credit")

//   expense-categories (subcollection) /{categoryId}
//       primary: string
//       secondary: [string]

//   income-categories (subcollection) /{categoryId}
//       primary: string
//       secondary: [string]

//   collections (subcollection) /{collectionId}
//       primary: string
//       secondary: [string]
// 
//   subjects (subcollection) /{personId}
//       name: string

//   tags (subcollection)/{tagId}
//     name: string
//     entryIds: list of entryIds

//   entries (subcollection)
//     entries/{entryId}
//       type: string ("income" | "expense" | "transfer")
//       category: string         // reference to categories/{categoryId}
//       accountId: string          // reference to accounts/{accountId}
//       personId: string           // reference to predefined persons
//       collection: string       // reference to collections/{collectionId}
//       datetime: timestamp
//       notes: notes
//       amount: number
//       createdBy: string          // userId
//       lastModifiedBy: string     // userId

let db = null;
let offline = false;
let token = null;
let selectedRepos = null;
let settingsMap = null;
let currentUser = null;
let userEmail = null;
let currentLang = 'zh';
let accountManagementBusy = false;
let userDoc = null; // this variable will contain all data under this userId in the Users collection
let householdDocs = {}; // this variable will contain all data of each household to which this userId has access

function disableBrowserAutofill(root = document) {
  if (root instanceof Element && root.matches("form, input, textarea")) {
    root.setAttribute("autocomplete", "off");
  }

  root.querySelectorAll("form, input, textarea").forEach(element => {
    element.setAttribute("autocomplete", "off");
  });

  const editableFields = [];
  if (root instanceof Element && root.matches("input, textarea")) {
    editableFields.push(root);
  }
  editableFields.push(...root.querySelectorAll("input, textarea"));

  editableFields.forEach(element => {
    element.setAttribute("autocorrect", "off");
    element.setAttribute("autocapitalize", "off");
    element.setAttribute("spellcheck", "false");
  });
}

disableBrowserAutofill();
new MutationObserver(records => {
  records.forEach(record => {
    record.addedNodes.forEach(node => {
      if (node instanceof Element) {
        disableBrowserAutofill(node);
      }
    });
  });
}).observe(document.documentElement, { childList: true, subtree: true });

const LOCAL_DB_KEY = "ledger_dbs";
const LOCAL_LOG_KEY = "ledger_logs";
const LAST_SYNC_KEY = "ledger_lastSynced";
let localLedgerDataMap = null;
let localLogMap = null;
let lastSyncedMap = null;
let pinnedEntries = [];

let workspace = { 'transactions': {} } // use this variable to store temporary transaction data before being saved
//workspace = {
//   create or transactions[id]: {
//     amount: amount, 
//     amountCalulation: string,
//     inputTransactionTime: datetime,
//     inputTypeIndex: typeIndex,
//     inputType: type, 
//     inputNotes: notes,
//     tags: array, 
//     expense: {
//        repoId, 
//        primaryCategory, 
//        secondaryCategory, 
//        primaryAccount, 
//        secondaryAccount, 
//        subject, 
//        collection
//     },
//     income: {},
//     transfer: {
//        toAmount: amount, 
//        toAmountCalculation: string,
//       },
//     balance: {},
//   }
// }
const transactionTypes = ["expense", "income", "transfer", "balance"];
const accountTypes = ["cashAccounts", "creditCards", "depositoryAccounts", "storedValueCards", "investmentAccounts"];

let selectedRepo = null;
let currentBase = "home";
let latestPage = null;
let latestTitle = null;
let latestOptions = null;

const monthNames = {
  zh: ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
};

const supportedCurrencies = ["CNY", "USD", "CAD", "HKD", "JPY", "EUR", "GBP", "AUD", "SGD", "KRW", "CHF", "NZD"];
const currencyNames = {
  zh: new Intl.DisplayNames(["zh-CN"], { type: "currency" }),
  en: new Intl.DisplayNames(["en"], { type: "currency" })
};

function formatCurrencyLabel(currency) {
  const name = currencyNames[currentLang].of(currency);
  return name && name !== currency ? `${currency} · ${name}` : currency;
}

let baseCurrency = "CNY";
let exchangeRateCache = {};
let exchangeRateRequest = null;
let exchangeRateWriteQueue = Promise.resolve();

const translations = {
  en: {
    loginTitle: "Login or Signup",
    loginWithGitHub: "Login with GitHub",
    back: "Back",
    searchAction: "Search",
    addAction: "Add",
    bookmarkAction: "Bookmark page",
    removeBookmarkAction: "Remove bookmark",
    welcome: "Welcome, ",
    settingsSubtitle: "A little more mindful, one entry at a time.",
    settingsEntriesLabel: "Recorded",
    settingsEntriesUnit: "bills",
    settingsDaysLabel: "Logged for",
    settingsDaysUnit: "days",
    homeRecordsLabel: "entries",
    homeNetLabel: "Net",
    homeTitle: "Home",
    incomeMinusExpense: "Income - Expense",
    today: "Today",
    thisMonth: "This Month",
    thisYear: "This Year",
    all: "All",
    alerts: "Alerts",
    comma: ", ",
    primaryAccount: "Primary Account",
    transaction: "Transaction",
    expense: "Expense",
    income: "Income",
    transfer: "Transfer",
    balance: "Balance",
    type: "Type",
    household: "Household",
    category: "Category",
    account: "Account",
    cashAccounts: "Cash Accounts",
    creditCards: "Credit Cards",
    depositoryAccounts: "Depository Accounts",
    storedValueCards: "Stored-Value Cards",
    investmentAccounts: "Investment Accounts",
    statementDistance: (month, days) => `${days} days to ${month} statement`,
    dueDistance: (month, days) => `${days} days to ${month} statement due date`,
    overdue: (month, days) => `${month} statement overdue by ${days} days`,
    paid: (month) => `${month} statement has been paid`,
    available: (amount) => `Available ${amount}`,
    paidCheckbox: "Paid for this cycle",
    statementLabel: "Statement Date",
    dueLabel: "Due Date",
    creditLimitLabel: "Credit Limit",
    time: "Time",
    now: "Now",
    dismiss: "Dismiss ▼",
    datePrefixes: ["2 days ago ", "Yesterday ", "Today ", "Tomorrow ", "In 2 days "],
    subject: "subject",
    collection: "Collection",
    tags: "Tags",
    enterTagName: "Enter tag name",
    merchant: "Merchant",
    exchangeRate: "Ex. Rate",
    transferFrom: "From",
    transferTo: "To",
    item: "Item",
    unitPrice: "Unit price",
    totalPrice: "Total price orinventory-batch-content Quantity",
    notes: "Notes",
    save: "✔️Save",
    saveAction: "Save",
    pinEntryAction: "Pin entry",
    savedSuccess: "Save success!",
    loyaltyPrograms: "Loyalty Programs",
    loyaltySort: "Sort",
    loyaltySortCustom: "Custom",
    loyaltySortExpiry: "Expiry date",
    personalSettingsTitle: "Personal Settings",
    openPersonalSettings: "Open Personal Settings",
    timestampNotes: "The timestamps below indicate the most recent edit times of data retrieved during your last online session. Please note that, if you are offline, these timestamps do not reflect edits made on this device, nor do they represent the latest edits on the server.",
    labels: "Labels",
    manageExpenseCategories: "Manage expense categories",
    manageIncomeCategories: "Manage income categories",
    manageCollections: "Manage collections",
    manageSubjects: "Manage subjects",
    primaryCategoryName: "Name for a primary category",
    secondaryCategoryName: "Name for a secondary category",
    labelName: "Name for a label",
    createPrimaryCategory: "Create a new primary category",
    createSecondaryCategory: "Create a new secondary category",
    createLabel: "Create a new label",
    noPrimaryCategories: "No primary categories yet.",
    noSecondaryCategories: "No secondary categories yet.",
    cancel: "Cancel",
    labelDeletionInstructions: `
      <p>Use the checkboxes to select items for deletion.</p>
      <p><strong>Please note:</strong> deleting a label will <strong>permanently remove all associated transactions</strong>. Deleting a <strong>primary category</strong> will also <strong>permanently remove all of its secondary categories and their associated transactions</strong>.</p>`,
    myHouseholdsTitle: "My Households",
    manageHousehold: "Invite or remove users",
    language: "Language",
    languageSwitched: "Language switched to English",
    languageSwitchFailed: "Failed to save language",
    fontsizeTitle: "Fontsize",
    fontsizeChanged: "Fontsize changed",
    fontsizeChangeFailed: "Failed to save fontsize",
    themeColorTitle: "Theme Color",
    themeColorChange: "Change theme color",
    restoreDefault: "Restore default",
    themeColorChanged: "Theme color changed",
    themeColorChangeFailed: "Failed to save theme color",
    colorSchemeTitle: "Color Scheme",
    colorSchemeOptions: ["Income Red / Expense Blue", "Income Blue / Expense Red"],
    colorSchemeSwitched: "Color scheme is now changed",
    colorSchemeSwitchFailed: "Failed to save color scheme",
    homeImageTitle: "Homepage Image",
    manage: "Manage",
    manageAccount: "Manage account",
    manageHomeImage: "Manage homepage images",
    add: "Add",
    upload: "Upload",
    duplicate: "Duplicate",
    edit: "Edit",
    delete: "Delete",
    homeImageInstruction: "You may add the URL links to the online pictures you would like to use here.",
    homeImageSaved: "Homepage images saved",
    homeImageSaveFailed: "Failed to save homepage images",
    defaults: 'Templates',
    manageDefaults: 'Manage transaction templates',
    logout: "Logout",
    deleteAccount: "Delete my account",
    navAccounts: "Accounts",
    navTransaction: "Create",
    navUtilities: "Utilities",
    settings: "Settings",
    about: "About",
    help: "Help",
    helpContent: `
      <h2>Help</h2>
      <p>A <strong>collection</strong> groups <strong>entries</strong> of the same nature across different <strong>types</strong> togother. You can view <strong>entries</strong> organized by <strong>collections</strong> in <strong>dashboards</strong>.</p>
      <p><strong>Tags</strong> are flexible labels you can assign to <strong>entries</strong>. When you search for a keyword, any <strong>tags</strong> containing that keyword will appear in the results.</p>
      <p>While <strong>collections</strong> and <strong>tags</strong> may look similar, they serve different purposes:
      <ul>
        <li>The <strong>collection</strong> of an <strong>entry</strong> is usually fixed and used for categorization. Each <strong>entry</strong> belongs to only one <strong>collection</strong>.</li>
        <li><strong>Tags</strong> are flexible and used for temporary and miscellaneous grouping. You may attach any <strong>tag</strong> to an <strong>entry</strong>. Each <strong>entry</strong> can carry multiple <strong>tags</strong>.</li>
      </ul>
      </p>
    `,
    acknowledgements: "Acknowledgements",
    acknowledgementsContent: `
      <h2>Acknowledgements</h2>
      <p>This web app would not have been possible without the following services:</p>
      <ul>
        <li><strong><a href="https://github.com" target="_blank" rel="noopener noreferrer">GitHub</a></strong> — for hosting the webpage code repository and user data</li>
        <li><strong><a href="https://vercel.com" target="_blank" rel="noopener noreferrer">Vercel</a></strong> — for deploying and hosting the live web app</li>
        <li><strong><a href="https://copilot.microsoft.com" target="_blank" rel="noopener noreferrer">Copilot</a></strong> — for assisting with coding and development</li>
      </ul>
    `,
    privacy: "Privacy Statement",
    privacyContent: `
      <h2>Privacy Statement</h2>
      <p>Your data is securely stored in your GitHub repository. Anyone you grant repository access to will be able to view and modify your data.</p>
      <p>
        The project owner has no access to your data. For any questions regarding the project, please contact the project owner (Xiaoxin Chen) at: 
        <a href="mailto:jerryc1994@hotmail.com" target="_blank" rel="noopener noreferrer">jerryc1994@hotmail.com</a>.
      </p>
    `
  },
  zh: {
    loginTitle: "登录或注册",
    loginWithGitHub: "通过GitHub账户登录",
    back: "返回",
    searchAction: "搜索",
    addAction: "添加",
    pinEntryAction: "固定账单",
    bookmarkAction: "收藏页面",
    removeBookmarkAction: "取消收藏",
    welcome: "欢迎，",
    settingsSubtitle: "认真记录生活里的每一笔。",
    settingsEntriesLabel: "已记录",
    settingsEntriesUnit: "笔账单",
    settingsDaysLabel: "已记账",
    settingsDaysUnit: "天",
    homeRecordsLabel: "笔记录",
    homeNetLabel: "结余",
    homeTitle: "首页",
    incomeMinusExpense: "收入 - 支出",
    today: "今天",
    thisMonth: "本月",
    thisYear: "本年",
    all: "全部",
    alerts: "提醒",
    comma: "，",
    primaryAccount: "主账户",
    transaction: "交易",
    expense: "支出",
    income: "收入",
    transfer: "转账",
    balance: "余额",
    household: "家庭",
    category: "分类",
    account: "账户",
    cashAccounts: "现金账户",
    creditCards: "信用卡",
    depositoryAccounts: "银行账户",
    storedValueCards: "储值卡",
    investmentAccounts: "投资账户",
    statementDistance: (month, days) => `距离 ${month} 月账单还有 ${days} 天`,
    dueDistance: (month, days) => `距离 ${month} 月账单还款日还有 ${days} 天`,
    overdue: (month, days) => `${month} 月账单已逾期 ${days} 天`,
    paid: (month) => `${month} 月账单已还清`,
    available: (amount) => `可用 ${amount}`,
    paidCheckbox: "本期已还清",
    statementLabel: "账单日",
    dueLabel: "还款日",
    creditLimitLabel: "信用额度",
    time: "时间",
    now: "现在",
    dismiss: "收起 ▼",
    datePrefixes: ["前天 ", "昨天 ", "今天 ", "明天 ", "后天 "],
    subject: "对象",
    collection: "项目",
    tags: "标签",
    enterTagName: "输入标签名称",
    merchant: "商户",
    exchangeRate: "汇率",
    transferFrom: "转出",
    transferTo: "转入",
    item: "条目",
    unitPrice: "单价",
    totalPrice: "总价或数量",
    notes: "备注",
    save: "✔️保存",
    saveAction: "保存",
    savedSuccess: "保存成功!",
    loyaltyPrograms: "会员计划",
    loyaltySort: "排序",
    loyaltySortCustom: "自定义",
    loyaltySortExpiry: "到期日",
    personalSettingsTitle: "个人偏好",
    openPersonalSettings: "打开个人偏好",
    timestampNotes: "以下时间戳表示上次联网时获取的数据的最新编辑时间。请注意，如果您正处于离线状态，这些时间戳既不代表本设备上的最新编辑时间，也不代表服务器端的最新编辑时间。",
    labels: "类别",
    manageExpenseCategories: "管理支出分类",
    manageIncomeCategories: "管理收入分类",
    manageCollections: "管理项目",
    manageSubjects: "管理交易对象",
    primaryCategoryName: "一级分类名称",
    secondaryCategoryName: "二级分类名称",
    labelName: "标签名称",
    createPrimaryCategory: "新建一级分类",
    createSecondaryCategory: "新建二级分类",
    createLabel: "新建标签",
    noPrimaryCategories: "暂无一级分类",
    noSecondaryCategories: "暂无二级分类",
    cancel: "取消",
    labelDeletionInstructions: `
      <p>使用左侧复选框可一次选择多个项目进行删除。</p>
      <p><strong>请注意：</strong> 删除标签将<strong>永久删除其关联的所有交易</strong>。删除<strong>一级分类</strong>时，其下所有<strong>二级分类</strong>及其关联的交易也会被<strong>永久删除</strong>。</p>`,
    myHouseholdsTitle: "我的家庭",
    manageHousehold: "邀请或移除用户",
    language: "语言",
    languageSwitched: "语言已切换为 中文",
    languageSwitchFailed: "语言保存出错",
    fontsizeTitle: "字体大小",
    fontsizeChanged: "字体大小已更改",
    fontsizeChangeFailed: "字体大小保存出错",
    themeColorTitle: "主题色",
    themeColorChange: "更换主题色",
    restoreDefault: "恢复默认",
    themeColorChanged: "主题色已更改",
    themeColorChangeFailed: "主题色保存出错",
    colorSchemeTitle: "颜色方案",
    colorSchemeOptions: ["收入红 / 支出蓝", "收入蓝 / 支出红"],
    colorSchemeSwitched: "颜色方案已更新",
    colorSchemeSwitchFailed: "颜色方案保存出错",
    homeImageTitle: "首页图",
    manage: "管理",
    manageAccount: "管理账户",
    manageHomeImage: "管理首页图",
    add: "增加",
    upload: "上传",
    duplicate: "复制",
    edit: "编辑",
    delete: "删除",
    homeImageInstruction: "您可在此处添加您想要使用的在线图片链接。",
    homeImageSaved: "首页图链接已保存",
    homeImageSaveFailed: "首页图保存出错",
    defaults: '交易模版',
    manageDefaults: '管理交易模版',
    logout: "退出登录",
    deleteAccount: "删除账户",
    navAccounts: "账户",
    navTransaction: "记一笔",
    navUtilities: "工具",
    settings: "设置",
    about: "关于",
    help: "使用帮助",
    helpContent: `
      <h2>使用帮助</h2>
      <p><strong>项目</strong>可将性质相同的<strong>条目</strong>组合在一起，不论<strong>类型</strong>。你可以在<strong>看板</strong>中按<strong>项目</strong>类别查看<strong>条目</strong>。</p>
      <p><strong>标签</strong>可用于灵活地标记<strong>条目</strong>。当你搜索某个关键词时，任何包含该关键词的<strong>标签</strong>都会出现在结果中。</p>
      <p><strong>项目</strong>和<strong>标签</strong>乍一看很相似，但它们并不一样：
      <ul>
        <li><strong>项目</strong>通常是固定的，作分类用途。每个<strong>条目</strong>只属于一个<strong>项目</strong>。</li>
        <li><strong>标签</strong>较为灵活，可用于暂时的、各种各样的分组。你可以通过<strong>标签</strong>来随意标记每个<strong>条目</strong>。一个<strong>条目</strong>可同时拥有多个<strong>标签</strong>。</li>
      </ul>
      </p>
    `,
    acknowledgements: "致谢",
    acknowledgementsContent: `
      <h2>致谢</h2>
      <p>本网页应用的实现离不开以下服务：</p>
      <ul>
        <li><strong><a href="https://github.com" target="_blank" rel="noopener noreferrer">GitHub</a></strong> —— 用于托管网页代码仓库和用户数据</li>
        <li><strong><a href="https://vercel.com" target="_blank" rel="noopener noreferrer">Vercel</a></strong> —— 用于部署和托管线上网页应用</li>
        <li><strong><a href="https://copilot.microsoft.com" target="_blank" rel="noopener noreferrer">Copilot</a></strong> —— 用于协助编码与开发</li>
      </ul>
    `,
    privacy: "隐私",
    privacyContent: `
      <h2>隐私声明</h2>
      <p>用户数据安全地存储在您的 GitHub 仓库中。任何被您授予仓库访问权限的用户都可以查看和修改这些数据。</p>
      <p>
        项目所有者无权访问您的数据。如有任何项目相关的问题，请联系项目所有者（Xiaoxin Chen）： 
        <a href="mailto:jerryc1994@hotmail.com" target="_blank" rel="noopener noreferrer">jerryc1994@hotmail.com</a>。
      </p>
    `
  }
};

window.translations = translations;
window.currentLang = currentLang;

// if ('serviceWorker' in navigator) {
//   navigator.serviceWorker.register('/service-worker.js')
//     .then(() => console.log('Service Worker registered'));
// }

if (isMobileBrowser()) { // use a smaller font for mobile
  // Get current value of --font-size
  let current = getComputedStyle(document.documentElement)
    .getPropertyValue("--font-size");
  // Trim and parse (assumes it's in rem)
  current = parseFloat(current);
  // Subtract 0.1
  let newSize = current - 0.1;
  // Set it back with unit
  document.documentElement.style.setProperty("--font-size", newSize + "rem");
}

import { get, set, del } from "https://cdn.jsdelivr.net/npm/idb-keyval@6/+esm";

async function loadLocalJsonData(filename, defaultValue = null) {
  const root = await navigator.storage.getDirectory();
  try {
    const handle = await root.getFileHandle(filename);
    const file = await handle.getFile();
    return JSON.parse(await file.text());
  } catch {
    return defaultValue;
  }
}

async function saveLocalJsonData(filename, data) {
  const root = await navigator.storage.getDirectory();
  const handle = await root.getFileHandle(filename, { create: true });
  const writable = await handle.createWritable();
  await writable.write(JSON.stringify(data));
  await writable.close();
}

async function deleteLocalJsonData(filename) {
  const root = await navigator.storage.getDirectory();
  try {
    await root.removeEntry(filename);
  } catch (err) {
    // File does not exist — safe to ignore
  }
}

async function listOPFSFiles(folderName) {
  const root = await navigator.storage.getDirectory();
  const folder = await root.getDirectoryHandle(folderName, { create: true });

  const files = [];
  for await (const name of folder.keys()) files.push(name);
  return files;
}

async function resizeImage(file, { maxWidth, maxHeight, quality = 0.9, type = "image/jpeg" }) {
  const bitmap = await createImageBitmap(file);

  let { width, height } = bitmap;

  const ratio = Math.min(maxWidth / width, maxHeight / height, 1);
  width = Math.round(width * ratio);
  height = Math.round(height * ratio);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, width, height);

  return await new Promise(resolve =>
    canvas.toBlob(resolve, type, quality)
  );
}

async function saveFileToOPFS(folderName, blob, filename, skipResize = false) {
  let finalBlob = blob;

  if (!skipResize) {
    if (folderName === "homeImages") {
      finalBlob = await resizeImage(blob, {
        maxWidth: 1600,
        maxHeight: 1600,
        quality: 0.85,
        type: "image/jpeg"
      });
    } else if (folderName === "icons") {
      finalBlob = await resizeImage(blob, {
        maxWidth: 256,
        maxHeight: 256,
        quality: 0.9,
        type: "image/png"
      });
    }
  }

  const root = await navigator.storage.getDirectory();
  const folder = await root.getDirectoryHandle(folderName, { create: true });

  const fileHandle = await folder.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(await finalBlob.arrayBuffer());
  await writable.close();

  return `opfs://${folderName}/${filename}`;
}

async function deleteOPFSFile(folderName, filename) {
  const root = await navigator.storage.getDirectory();
  const folder = await root.getDirectoryHandle(folderName, { create: true });

  try {
    await folder.removeEntry(filename);
  } catch (err) {
    console.error(`Failed to delete OPFS file: ${folderName}/${filename}`, err);
  }
}

async function cleanupLocalFolder(folderName, usedPaths) {
  const usedNames = new Set(
    usedPaths
      .filter(p => p.startsWith(`opfs://${folderName}/`))
      .map(p => p.split("/").pop())
  );

  const existing = await listOPFSFiles(folderName);

  for (const name of existing) {
    if (!usedNames.has(name)) {
      await deleteOPFSFile(folderName, name);
    }
  }
}

async function showRepoSelectionAndMergeRepos(ledgerRepos, incompatible) {
  const container = document.querySelector("#repoList-page .scroll");

  const validIds = new Set(ledgerRepos.map(r => r.id));

  // Build UI
  container.innerHTML = `
    <h3>Resolve Repository Selection</h3>

    ${incompatible.length > 0
      ? `
      <p>The following local/offline repos no longer exist on GitHub.  
      You may merge them into a GitHub repo OR skip syncing them:</p>

      ${incompatible
        .map(
          local => `
        <div class="merge-block">
          <strong>${local.name}</strong>
          <select class="merge-target" data-local-id="${local.id}">
            <option value="">-- Skip syncing this local repo --</option>
            ${ledgerRepos
              .map(r => `<option value="${r.id}">${r.full_name}</option>`)
              .join("")}
          </select>
        </div>
      `
        )
        .join("")}
      `
      : `<p>No incompatible repos detected.</p>`
    }

    <h3>Select a repository to store personal settings</h3>
    <select id="personalRepoSelect">
      <option value="">-- Select one --</option>
      ${ledgerRepos
      .map(
        r => `
        <option value="${r.full_name}" data-id="${r.id}">
          ${r.full_name}
        </option>`
      )
      .join("")}
    </select>

    <h3>Select repositories for ledger data</h3>
    <ul>
      ${ledgerRepos
      .map(
        r => `
        <li>
          <label>
            <input type="checkbox" class="ledger-repo"
              value="${r.full_name}"
              data-id="${r.id}"
              data-owner-id="${r.owner.id}">
            ${r.full_name}
          </label>
        </li>`
      )
      .join("")}
    </ul>
    <p id="noAdditionalReposMsg" style="display:none; opacity:0.7; font-style:italic;">
      No additional private repositories are available under your GitHub account (including repos shared with you).
    </p>

    <div class="actions">
      <button id="confirmRepoSelection">Confirm</button>
    </div>
  `;

  showPage('repoList', 'Select repos');

  // Hide ledger repos that were selected as merge targets
  function updateLedgerCheckboxVisibility() {
    const mergeSelections = document.querySelectorAll(".merge-target");
    const selectedMergeIds = new Set(
      Array.from(mergeSelections)
        .map(sel => sel.value)
        .filter(v => v !== "")
    );

    let visibleCount = 0;

    document.querySelectorAll(".ledger-repo").forEach(cb => {
      const li = cb.closest("li");

      if (selectedMergeIds.has(cb.dataset.id)) {
        li.style.display = "none";
        cb.checked = false;
      } else {
        li.style.display = "";
        visibleCount++;
      }
    });

    // Show or hide the "no additional repos" message
    const msg = document.getElementById("noAdditionalReposMsg");
    msg.style.display = visibleCount === 0 ? "block" : "none";
  }

  // Run once initially
  updateLedgerCheckboxVisibility();

  // Run whenever user changes a merge dropdown
  document.querySelectorAll(".merge-target").forEach(sel => {
    sel.addEventListener("change", updateLedgerCheckboxVisibility);
  });

  // Pre-select valid ledger repos
  if (selectedRepos && selectedRepos.ledgerRepos) {
    selectedRepos.ledgerRepos.forEach(sel => {
      if (validIds.has(sel.id)) {
        const cb = document.querySelector(`.ledger-repo[data-id="${sel.id}"]`);
        if (cb) cb.checked = true;
      }
    });
  }

  // Pre-select personal repo if still valid
  if (selectedRepos && selectedRepos.personalSettingsRepo) {
    const pid = selectedRepos.personalSettingsRepo.id;
    const opt = document.querySelector(`#personalRepoSelect option[data-id="${pid}"]`);
    if (opt) opt.selected = true;
  }

  // Handle confirmation
  document.getElementById("confirmRepoSelection").onclick = async () => {
    // Validate personal repo
    const personalSelect = document.getElementById("personalRepoSelect");
    const personalName = personalSelect.value;
    const personalId = Number(personalSelect.selectedOptions[0]?.dataset.id);

    if (!personalName) {
      alert("Please select a personal settings repo.");
      return;
    }

    // Ledger repos (ADDITIONAL repos only)
    const ledgerSelections = Array.from(document.querySelectorAll(".ledger-repo"))
      .filter(cb => cb.checked)
      .map(cb => ({
        id: Number(cb.dataset.id),
        name: cb.value,
        ownerId: Number(cb.dataset.ownerId),
        skipSync: false
      }));

    // Handle merging of incompatible repos
    const mergeSelections = Array.from(document.querySelectorAll(".merge-target"));

    for (const sel of mergeSelections) {
      const localId = sel.dataset.localId;
      const targetId = sel.value;

      if (targetId) {
        // Merge local DB into GitHub repo
        localLedgerDataMap[targetId] = localLedgerDataMap[localId];
        localLogMap[targetId] = localLogMap[localId];
        lastSyncedMap[targetId] = lastSyncedMap[localId];
        settingsMap[targetId] = settingsMap[localId];
        delete localLedgerDataMap[localId];
        delete localLogMap[localId];
        delete lastSyncedMap[localId];
        delete settingsMap[localId];
        const changes = readPendingChanges();
        changes.forEach(change => {
          if (change.scope === String(localId)) change.scope = String(targetId);
          if (change.scope === "grocery" && change.repoId === String(localId)) change.repoId = String(targetId);
        });
        localStorage.setItem(pendingSyncKey, JSON.stringify(changes));

        // Remove skipSync if merging now
        const repo = selectedRepos.ledgerRepos.find(r => r.id == localId);
        if (repo) repo.skipSync = false;

      } else {
        // User chose "Skip syncing"
        const repo = selectedRepos.ledgerRepos.find(r => r.id == localId);
        if (repo) repo.skipSync = true;
      }
    }

    await saveLocalJsonData("localLedgerDataMap.json", localLedgerDataMap);
    await saveLocalJsonData("localLogMap.json", localLogMap);
    await saveLocalJsonData("lastSyncedMap.json", lastSyncedMap);
    await saveLocalJsonData("ledger-settings.json", settingsMap);

    // Build final ledgerRepos list
    // Start with ALL existing repos (including skipped ones)
    // Build final ledgerRepos list
    const mergedLedgerRepos = selectedRepos.ledgerRepos.map(r => ({ ...r }));

    for (const sel of mergeSelections) {
      const localId = sel.dataset.localId;
      const targetId = Number(sel.value);

      if (targetId) {
        const targetRepo = ledgerRepos.find(r => r.id === targetId);

        // Find the local repo entry
        const idx = mergedLedgerRepos.findIndex(r => r.id == localId);

        if (idx !== -1 && targetRepo) {
          // ✔ Replace the local repo with the GitHub repo identity
          mergedLedgerRepos[idx] = {
            id: targetRepo.id,              // GitHub repo ID
            name: targetRepo.full_name,     // GitHub repo name
            ownerId: targetRepo.owner.id,   // GitHub owner ID
            skipSync: false
          };
        }
      } else {
        // Skip syncing
        const repo = mergedLedgerRepos.find(r => r.id == localId);
        if (repo) repo.skipSync = true;
      }
    }

    // Add additional checkbox-selected repos
    ledgerSelections.forEach(r => {
      if (!mergedLedgerRepos.some(x => x.id === r.id)) {
        mergedLedgerRepos.push({ ...r, skipSync: false });
      }
    });

    // Save new selectedRepos
    const newSelected = {
      personalSettingsRepo: { name: personalName, id: personalId },
      ledgerRepos: mergedLedgerRepos,
      activeLedgerRepo: mergedLedgerRepos[0]
    };

    await saveLocalJsonData("selectedRepos.json", newSelected);

    window.location.href = "/";
  };
}

const SQL = await initSqlJs({
  locateFile: file => `https://sql.js.org/dist/${file}`
});

function highlightDiff(a, b) {
  const aStr = String(a);
  const bStr = String(b);
  let resultA = "";
  let resultB = "";

  const maxLen = Math.max(aStr.length, bStr.length);

  for (let i = 0; i < maxLen; i++) {
    const ca = aStr[i] || "";
    const cb = bStr[i] || "";

    if (ca !== cb) {
      resultA += `<span style="color:#d66">${ca}</span>`;
      resultB += `<span style="color:#d66">${cb}</span>`;
    } else {
      resultA += ca;
      resultB += cb;
    }
  }

  return { a: resultA, b: resultB };
}

async function readOPFSFileAsBlob(opfsPath) {
  // opfsPath example: "opfs://homeImages/photo.jpg"
  const parts = opfsPath.replace("opfs://", "").split("/");
  const folderName = parts[0];
  const filename = parts[1];

  const root = await navigator.storage.getDirectory();
  const folder = await root.getDirectoryHandle(folderName, { create: false });
  const fileHandle = await folder.getFileHandle(filename, { create: false });
  const file = await fileHandle.getFile();

  return file; // File is a Blob subclass
}

async function pushFolderToCloud(folderName, repoName, localPaths, token) {
  // Create an array of upload tasks
  const tasks = localPaths
    .filter(path => path.startsWith(`opfs://${folderName}/`))
    .map(async path => {
      const filename = path.split("/").pop();
      const blob = await readOPFSFileAsBlob(path);
      await githubUploadFile(repoName, `${folderName}/${filename}`, blob, token);
    });

  // Run all uploads in parallel
  await Promise.all(tasks);
}

async function pullFolderFromCloud(folderName, repoName, cloudPaths, token) {
  const normalized = cloudPaths.map(p =>
    p.startsWith(`opfs://${folderName}/`)
      ? `${folderName}/${p.split("/").pop()}`
      : p
  );

  const tasks = normalized.map(async cloudPath => {
    const filename = cloudPath.split("/").pop();
    const blob = await downloadFileFromGitHub(repoName, cloudPath, token);
    if (blob) await saveFileToOPFS(folderName, blob, filename, true); // skipResize = true
  });

  await Promise.all(tasks); // run in parallel
}

async function cleanupCloudFolder(folderName, repoName, usedPaths, token) {
  // Extract only OPFS-based filenames
  const usedNames = new Set(
    usedPaths
      .filter(p => p.startsWith(`opfs://${folderName}/`))
      .map(p => p.split("/").pop())
  );

  // List all files currently in the cloud folder
  const cloudFiles = await githubListDirectory(repoName, folderName, token);

  // Delete unused files IN PARALLEL
  const tasks = cloudFiles.map(file => {
    if (!usedNames.has(file.name)) {
      // Use SHA directly → avoids extra GET call
      return githubDeleteFile(repoName, `${folderName}/${file.name}`, file.sha, token);
    }
  });

  await Promise.all(tasks);
}

function updateSyncProgress(percent, clear = false) { // clear=true forces removal of the progress bar
  const bar = document.getElementById("sync-progress-bar");
  const fill = document.getElementById("sync-progress-fill");

  if (!clear) {
    bar.style.display = "block";
    fill.style.width = percent + "%";
  }

  if (percent >= 100 || clear) {
    setTimeout(() => {
      bar.style.display = "none";
      fill.style.width = "0%";
    }, 500);
  }
}

const pendingSyncKey = "ledger-pending-sync-v1";
const syncGuardKey = "ledger-sync-interrupted-v1";
let pendingSyncBusy = false;
let activeSyncChangeIds = null;
let activeSyncCloudWins = null;
let activeSyncActions = null;

function nextSyncTimestamp(previous = 0) {
  if (!Number.isFinite(previous)) throw new Error("Invalid sync timestamp");
  return Math.max(Date.now(), previous + 1);
}

function getSyncDifferences(local, cloud) {
  const differences = [];
  function visit(a, b, path) {
    if (differences.length > 50 || Object.is(a, b)) return;
    if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
      for (const key of keys) {
        visit(a[key], b[key], `${path}[${JSON.stringify(key)}]`);
        if (differences.length > 50) break;
      }
    } else {
      differences.push({ path, local: a, cloud: b });
    }
  }
  visit(local, cloud, "$");
  return differences;
}

function chooseSyncConflict(repoName, differences) {
  const zh = currentLang === "zh";
  return new Promise(resolve => {
    const overlay = showPopupWindow({
      title: zh ? "同一版本的数据不同" : "Different data with the same version",
      message: "",
      buttons: [
        { text: zh ? "保留云端数据" : "Keep Cloud", onClick: () => resolve(true) },
        { text: zh ? "保留本地数据" : "Keep Local", onClick: () => resolve(false) }
      ],
      onOutsideClick: () => {}
    });
    const popup = overlay.querySelector(".glass-popup-window");
    popup.classList.add("sync-conflict-window");
    const details = document.createElement("pre");
    details.className = "sync-diff";
    const format = value => {
      const text = value === undefined ? (zh ? "不存在" : "missing") : JSON.stringify(value);
      return text.length > 200 ? text.slice(0, 200) + "…" : text;
    };
    const lines = differences.slice(0, 50).map(item =>
      `${item.path}\n${zh ? "本地" : "Local"}: ${format(item.local)}\n${zh ? "云端" : "Cloud"}: ${format(item.cloud)}`);
    if (differences.length > 50) lines.push(zh ? "还有更多差异未显示。" : "Additional differences are not shown.");
    details.textContent = `${repoName}\n\n${lines.join("\n\n")}`;
    popup.insertBefore(details, popup.querySelector(".glass-popup-buttons"));
  });
}

function readPendingChanges() {
  const raw = localStorage.getItem(pendingSyncKey);
  if (!raw) return [];
  const changes = JSON.parse(raw);
  if (!Array.isArray(changes)) throw new Error("Invalid pending sync record");
  return changes;
}

function queueSyncChange(options, zh, en) {
  try {
    const changes = readPendingChanges();
    changes.push({
      id: crypto.randomUUID(),
      scope: options.grocery ? "grocery" : options.syncPersonalSettings ? "personal" : String(options.repoId),
      ...(options.grocery ? { repoId: String(options.repoId) } : {}),
      zh,
      en,
      timestamp: Date.now()
    });
    localStorage.setItem(pendingSyncKey, JSON.stringify(changes));
    renderPendingSyncBubble();
  } catch (error) {
    console.error("Failed to record pending change:", error);
    showStatusMessage(currentLang === "zh"
      ? "更改已保存，但无法记录待同步状态，请检查浏览器存储。"
      : "Saved locally, but the pending sync record could not be stored. Check browser storage.", "error", 8000);
    throw error;
  }
}

function assertSyncChangesUnchanged() {
  if (!activeSyncChangeIds) return;
  const ids = readPendingChanges().map(change => change.id);
  if (JSON.stringify(ids) !== activeSyncChangeIds) {
    throw new Error("Local changes occurred while synchronization was running");
  }
}

function markCloudOverwrite(scope, changed) {
  if (activeSyncActions && changed) activeSyncActions.add("cloud");
  if (activeSyncCloudWins && changed && readPendingChanges().some(change => change.scope === scope)) {
    activeSyncCloudWins.add(scope);
  }
}

function renderPendingSyncBubble() {
  const bubble = document.getElementById("pending-sync-bubble");
  if (!bubble) return;
  if (!token) {
    bubble.hidden = true;
    return;
  }
  let changes;
  try {
    changes = readPendingChanges();
  } catch (error) {
    console.error("Failed to read pending changes:", error);
    bubble.hidden = false;
    bubble.textContent = currentLang === "zh" ? "待同步记录无法读取" : "Cannot read pending changes";
    bubble.title = currentLang === "zh" ? "待同步记录无法读取" : "Cannot read pending sync record";
    bubble.setAttribute("aria-label", bubble.title);
    positionPendingSyncBubble();
    return;
  }
  const interrupted = !!localStorage.getItem(syncGuardKey) && !pendingSyncBusy;
  bubble.hidden = !changes.length && !interrupted;
  if (changes.length) {
    bubble.textContent = currentLang === "zh"
      ? `${changes.length} 条改动未上传${interrupted ? " · 同步暂停" : ""}`
      : `${changes.length} unsynced ${changes.length === 1 ? "change" : "changes"}${interrupted ? " · Sync paused" : ""}`;
  } else {
    bubble.textContent = currentLang === "zh" ? "同步暂停" : "Sync paused";
  }
  bubble.title = bubble.textContent;
  bubble.setAttribute("aria-label", bubble.title);
  positionPendingSyncBubble();
}

function positionPendingSyncBubble() {
  const bubble = document.getElementById("pending-sync-bubble");
  if (!bubble || bubble.hidden) return;
  const position = localStorage.getItem("ledger-pending-bubble-position-v1");
  if (!position) return;
  try {
    const saved = JSON.parse(position);
    if ((saved.side !== "left" && saved.side !== "right") || !Number.isFinite(saved.top)) {
      throw new Error("Invalid sync bubble position");
    }
    bubble.style.left = saved.side === "left" ? "10px" : `${Math.max(0, window.innerWidth - bubble.offsetWidth - 10)}px`;
    bubble.style.top = `${Math.max(0, Math.min(window.innerHeight - bubble.offsetHeight, saved.top))}px`;
    bubble.style.right = "auto";
  } catch (error) {
    console.error("Failed to restore sync bubble position:", error);
  }
}

function openPendingSyncDetails() {
  let changes;
  try {
    changes = readPendingChanges();
  } catch (error) {
    console.error("Failed to read pending changes:", error);
    showStatusMessage(currentLang === "zh" ? "无法读取待同步记录，请检查浏览器存储。" : "Cannot read pending sync records. Check browser storage.", "error", 8000);
    return;
  }
  const zh = currentLang === "zh";
  const interrupted = !!localStorage.getItem(syncGuardKey);
  showPopupWindow({
    title: changes.length
      ? (zh ? `${changes.length} 项改动待同步` : `${changes.length} pending changes`)
      : (zh ? "同步暂停" : "Sync paused"),
    message: `<ul class="pending-sync-list"></ul><p class="pending-sync-error"></p>`,
    buttons: [
      { text: zh ? "关闭" : "Close" },
      { text: interrupted ? (zh ? "重试" : "Retry") : (zh ? "同步" : "Sync"), primary: true,
        onClick: () => { void runTrackedSync(true); } }
    ],
    onOutsideClick: overlay => overlay.remove()
  });
  const popups = document.querySelectorAll(".glass-popup-overlay");
  const popup = popups[popups.length - 1];
  popup.querySelector(".glass-popup-window").classList.add("pending-sync-window");
  const list = popup.querySelector(".pending-sync-list");
  changes.forEach(change => {
    const item = document.createElement("li");
    const repoId = change.scope === "grocery" ? change.repoId : change.scope;
    const repo = selectedRepos?.ledgerRepos?.find(r => String(r.id) === repoId);
    const scope = change.scope === "personal" ? (zh ? "个人设置" : "Personal settings")
      : change.scope === "grocery" ? `${zh ? "购物搜索" : "Grocery search"} (${repo?.name || repoId})`
      : (repo?.name || change.scope);
    item.textContent = `${scope}: ${zh ? change.zh : change.en}`;
    list.appendChild(item);
  });
  if (interrupted) {
    popup.querySelector(".pending-sync-error").textContent = zh
      ? "上次同步未完成，自动同步已暂停。"
      : "The last sync did not finish. Automatic sync is paused.";
  }
}

function initializePendingSyncBubble() {
  const bubble = document.getElementById("pending-sync-bubble");
  let left = 0;
  let top = 0;
  attachMobileGesture(bubble, {
    enableClick: true,
    dragMode: "immediate",
    dragDirection: "any",
    mouseDrag: true,
    onClick: openPendingSyncDetails,
    onDragStart: (event, el) => {
      const rect = el.getBoundingClientRect();
      left = rect.left;
      top = rect.top;
    },
    onDragMove: (event, el, startX, startY) => {
      const point = event.touches ? event.touches[0] : event;
      el.style.left = `${Math.max(0, Math.min(window.innerWidth - el.offsetWidth, left + point.clientX - startX))}px`;
      el.style.top = `${Math.max(0, Math.min(window.innerHeight - el.offsetHeight, top + point.clientY - startY))}px`;
      el.style.right = "auto";
    },
    onDragEnd: (event, el) => {
      const rect = el.getBoundingClientRect();
      const side = rect.left + rect.width / 2 < window.innerWidth / 2 ? "left" : "right";
      el.style.top = `${Math.max(0, Math.min(window.innerHeight - rect.height, rect.top))}px`;
      localStorage.setItem("ledger-pending-bubble-position-v1", JSON.stringify({ side, top: parseFloat(el.style.top) }));
      positionPendingSyncBubble();
    }
  });
  window.addEventListener("resize", positionPendingSyncBubble);
  window.addEventListener("storage", event => {
    if (event.key === pendingSyncKey || event.key === syncGuardKey) {
      renderPendingSyncBubble();
      if (event.key === syncGuardKey && event.newValue && !pendingSyncBusy) {
        showStatusMessage(currentLang === "zh"
          ? "另一个页面正在同步或同步中断，请先检查同步状态。"
          : "Another tab is syncing or sync was interrupted. Check sync status first.", "error", 8000);
      }
    }
  });
  renderPendingSyncBubble();
}

async function runTrackedSync(manual = false, lockHeld = false) {
  if (pendingSyncBusy) return;
  if (!token || !selectedRepos?.personalSettingsRepo) {
    if (manual) showStatusMessage(currentLang === "zh" ? "请先登录并选择同步仓库。" : "Sign in and select a sync repository first.", "error", 8000);
    return;
  }
  if (!lockHeld && navigator.locks) {
    pendingSyncBusy = true;
    try {
      return await navigator.locks.request("ledger-smart-sync", { ifAvailable: true }, async lock => {
        pendingSyncBusy = false;
        if (!lock) {
          showStatusMessage(currentLang === "zh" ? "另一个页面正在同步，请稍候并刷新本页面。" : "Another tab is syncing. Wait, then refresh this page.", "error", 8000);
          return false;
        }
        return runTrackedSync(manual, true);
      });
    } catch (error) {
      console.error("Could not acquire sync lock:", error);
      showStatusMessage(currentLang === "zh" ? "无法开始同步，请检查浏览器状态。" : "Could not start sync. Check your browser.", "error", 8000);
      return;
    } finally {
      pendingSyncBusy = false;
    }
  }
  const interrupted = localStorage.getItem(syncGuardKey);
  if (interrupted) {
    renderPendingSyncBubble();
    if (!manual) return;
  }
  let snapshot;
  try {
    snapshot = readPendingChanges();
  } catch (error) {
    console.error("Cannot sync without pending change records:", error);
    showStatusMessage(currentLang === "zh" ? "待同步记录无法读取，已暂停同步。" : "Pending records cannot be read; sync is paused.", "error", 8000);
    return;
  }
  pendingSyncBusy = true;
  activeSyncChangeIds = JSON.stringify(snapshot.map(change => change.id));
  activeSyncCloudWins = new Set();
  activeSyncActions = new Set();
  const blocker = document.createElement("div");
  blocker.className = "sync-interaction-blocker";
  document.body.appendChild(blocker);
  try {
    localStorage.setItem(syncGuardKey, "1");
    renderPendingSyncBubble();
    const result = await smartSync(selectedRepos, token);
    if (offline) throw new Error("GitHub is offline");
    const groceryChange = snapshot.find(change => change.scope === "grocery");
    const groceryRepo = groceryChange
      ? selectedRepos.ledgerRepos.find(repo => String(repo.id) === groceryChange.repoId)
      : selectedRepos.activeLedgerRepo;
    if (groceryRepo && !groceryRepo.skipSync) {
      const data = await syncGroceryWithCloud(groceryRepo, !!groceryChange);
      if (data) {
        result.add("grocery");
        if (refreshGrocerySearchData) refreshGrocerySearchData(data);
      }
    }
    assertSyncChangesUnchanged();
    const ids = new Set(snapshot.filter(change => result.has(change.scope)).map(change => change.id));
    const remaining = readPendingChanges().filter(change => !ids.has(change.id));
    localStorage.setItem(pendingSyncKey, JSON.stringify(remaining));
    localStorage.removeItem(syncGuardKey);
    if (manual || snapshot.length || activeSyncActions.size) {
      const messages = [];
      if (activeSyncActions.has("cloud")) messages.push(currentLang === "zh" ? "已载入云端数据" : "Cloud data loaded");
      if (activeSyncActions.has("upload")) messages.push(currentLang === "zh" ? "本地数据已上传" : "Local data uploaded");
      if (remaining.length) messages.push(currentLang === "zh" ? `仍有 ${remaining.length} 项改动未同步` : `${remaining.length} changes remain unsynced`);
      if (!messages.length) messages.push(currentLang === "zh" ? "同步完成" : "Sync completed");
      showStatusMessage(messages.join(currentLang === "zh" ? "；" : "; ") + (currentLang === "zh" ? "。" : "."), remaining.length ? "info" : "success", 6000);
    }
    return true;
  } catch (error) {
    console.error("Sync interrupted:", error);
    showStatusMessage(activeSyncCloudWins.size
      ? (currentLang === "zh"
        ? "同步未完成，部分本地改动可能已被云端覆盖。自动同步已暂停。"
        : "Sync did not finish; cloud data may have overwritten some local changes. Automatic sync is paused.")
      : (currentLang === "zh"
        ? "同步未完成，自动同步已暂停。"
        : "Sync did not finish. Automatic sync is paused."), "error", 10000);
  } finally {
    pendingSyncBusy = false;
    activeSyncChangeIds = null;
    activeSyncCloudWins = null;
    activeSyncActions = null;
    blocker.remove();
    updateSyncProgress(0, true);
    renderPendingSyncBubble();
  }
}

async function smartSync(selectedRepos, token, options = {}) {

  const syncedScopes = new Set();
  const push = options.push ?? false;
  const syncPersonalSettings = options.syncPersonalSettings ?? false;
  const syncHomeImages = options.syncHomeImages ?? false;
  const syncLedgerData = options.syncLedgerData ?? false;
  const repoId = options.repoId ?? null;

  // keep track of sync progress
  let completed = 0;
  let total = 0;

  // Count steps
  total += 1; // test offline
  total += 1; // personal settings
  total += selectedRepos.ledgerRepos.length; // each ledger

  // Use personal settings file to determine offline
  if (token) {
    let repoName = null;
    let cloud = null;
    let cloudDeleted = null;

    repoName = selectedRepos.personalSettingsRepo.name;

    try {
      cloud = await githubReadJson(repoName, "ledger-personal-settings.json", token);

      cloudDeleted = cloud?.deletedAtTimestamp || 0;
      offline = false;
    } catch (err) {
      console.error("GitHub sync failed:", err);

      showOfflineBanner("GitHub sync failed: " + err);
      offline = true;
      throw err;
    }

    completed++;
    updateSyncProgress(Math.round((completed / total) * 100));

    // Sync personal settings
    if (!offline) {
      const local = await loadLocalJsonData("ledger-personal-settings.json", null);

      const repoName = selectedRepos.personalSettingsRepo.name;
      // -----------------------------------------
      // cloud null OR cloud deleted → push
      // -----------------------------------------
      if ((push && syncPersonalSettings) || !cloud || cloudDeleted > 0) {
        await githubUploadFile(repoName, "ledger-personal-settings.json", local, token);

        if ((push && syncHomeImages) || !push) {
          // Push OPFS images → GitHub
          const localImages = local?.homeImages || [];
          await pushFolderToCloud("homeImages", repoName, localImages, token);
          await cleanupCloudFolder("homeImages", repoName, localImages, token); // Remove cloud images no longer referenced
        }
      }

      // if both local and cloud exist
      if (!push && cloud && !cloudDeleted && !local) {
        assertSyncChangesUnchanged();
        await saveLocalJsonData("ledger-personal-settings.json", cloud);
        markCloudOverwrite("personal", true);
        const cloudImages = cloud.homeImages || [];
        await pullFolderFromCloud("homeImages", repoName, cloudImages, token);
        await cleanupLocalFolder("homeImages", cloudImages);
      } else if (!push && cloud && !cloudDeleted) {

        const sameCreated = local.createdAt === cloud.createdAt;

        if (sameCreated) {
          let useCloud;
          if (local.updatedAt === cloud.updatedAt) {
            const differences = getSyncDifferences(local, cloud);
            if (differences.length) useCloud = await chooseSyncConflict(`${repoName} · ${currentLang === "zh" ? "个人设置" : "Personal settings"}`, differences);
          } else {
            useCloud = cloud.updatedAt > local.updatedAt;
          }
          if (useCloud === false) {
            await githubUploadFile(repoName, "ledger-personal-settings.json", local, token);

            const localImages = local.homeImages || [];
            await pushFolderToCloud("homeImages", repoName, localImages, token);
            await cleanupCloudFolder("homeImages", repoName, localImages, token);

          } else if (useCloud === true) {
            assertSyncChangesUnchanged();
            markCloudOverwrite("personal", JSON.stringify(local) !== JSON.stringify(cloud));
            await saveLocalJsonData("ledger-personal-settings.json", cloud);

            const cloudImages = cloud.homeImages || [];
            await pullFolderFromCloud("homeImages", repoName, cloudImages, token);
            await cleanupLocalFolder("homeImages", cloudImages);
          }

        } else {
          // createdAt different → use the version user chooses

          // Build bilingual popup
          const cloudCreatedStr = new Date(cloud.createdAt).toString();
          const localCreatedStr = new Date(local.createdAt).toString();

          const cloudUpdatedStr = new Date(cloud.updatedAt).toString();
          const localUpdatedStr = new Date(local.updatedAt).toString();

          const createdDiff = highlightDiff(cloudCreatedStr, localCreatedStr);
          const updatedDiff = highlightDiff(cloudUpdatedStr, localUpdatedStr);

          const title =
            currentLang === "en"
              ? "Choose Data Source"
              : "选择数据来源";

          const message =
            (currentLang === "en"
              ? "Cloud and Local personal settings both exist."
              : "云端和本地个人设置同时存在。") +
            "<br><br>" +
            `<b>${currentLang === "en" ? "Cloud repository:" : "云端仓库："}</b><br>${repoName}<br><br>` +
            `<b>${currentLang === "en" ? "Cloud created at:" : "云端创建时间："}</b><br>${createdDiff.a}<br><br>` +
            `<b>${currentLang === "en" ? "Cloud last updated:" : "云端最后更新时间："}</b><br>${updatedDiff.a}<br><br><br>` +
            `<b>${currentLang === "en" ? "Local created at:" : "本地创建时间："}</b><br>${createdDiff.b}<br><br>` +
            `<b>${currentLang === "en" ? "Local last updated:" : "本地最后更新时间："}</b><br>${updatedDiff.b}<br><br>` +
            (currentLang === "en"
              ? "Which version do you want to keep?"
              : "请选择要保留的版本：");

          const useCloud = await new Promise(resolve => {
            showPopupWindow({
              title,
              message,
              buttons: [
                {
                  text: currentLang === "en" ? "Keep Cloud" : "保留云端数据",
                  onClick: () => resolve(true)
                },
                {
                  text: currentLang === "en" ? "Keep Local" : "保留本地数据",
                  onClick: () => resolve(false)
                }
              ],
              onOutsideClick: (overlay) => {} // do nothing
            });
          });

          if (useCloud) {
            console.log(`[${repoName}] User chose cloud → overwrite local`);

            assertSyncChangesUnchanged();
            markCloudOverwrite("personal", JSON.stringify(local) !== JSON.stringify(cloud));
            await saveLocalJsonData("ledger-personal-settings.json", cloud);

            const cloudImages = cloud.homeImages || [];
            await pullFolderFromCloud("homeImages", repoName, cloudImages, token);
            await cleanupLocalFolder("homeImages", cloudImages);

          } else {
            console.log(`[${repoName}] User chose local → overwrite cloud`);

            await githubUploadFile(repoName, "ledger-personal-settings.json", local, token);

            const localImages = local.homeImages || [];
            await pushFolderToCloud("homeImages", repoName, localImages, token);
            await cleanupCloudFolder("homeImages", repoName, localImages, token);
          }
        }
      }

      syncedScopes.add("personal");
      completed++;
      updateSyncProgress(Math.round((completed / total) * 100));
    }
  } else { // no need for syncing when token is null
    completed = completed + 2;
    updateSyncProgress(Math.round((completed / total) * 100));
  }

  // Sync ledger data
  for (const repo of selectedRepos.ledgerRepos) {
    if (!push || (push && syncLedgerData && repo.id == repoId)) { // if either not in push mode, or in push mode and the instruction is to sync ledger data

      if (repo.skipSync) {
        console.log(`[${repo.name}] skipSync=true → skipping sync`);

        completed++;
        updateSyncProgress(Math.round((completed / total) * 100));
        continue;
      }

      const repoId = repo.id;
      const repoName = repo.name;

      const localLedgerData = localLedgerDataMap[repoId] || null;
      const localLog = localLogMap[repoId] || [];
      const lastSynced = lastSyncedMap[repoId] || 0;

      // ------------------------------------------------------------
      // 1. Detect if repo has data
      // ------------------------------------------------------------
      let repoHasData = null;

      if (token && !offline) {
        const remoteSettings = await githubReadJson(repoName, "ledger-settings.json", token);

        // A missing file is distinct from a failed or invalid response.
        if (remoteSettings) {
          repoHasData = true;
        } else {
          repoHasData = null;
        }
      }

      const localHasData = !!localLedgerData;

      // ------------------------------------------------------------
      // 2. No data anywhere → create empty
      // ------------------------------------------------------------
      if ((!token || !repoHasData) && !localHasData) {
        console.log(`[${repoName}] No data anywhere → create empty`);

        await initializeLedgerSettings(repoId);

        lastSyncedMap[repoId] = Date.now();

        completed++;
        updateSyncProgress(Math.round((completed / total) * 100));
        continue;
      }

      if (token && !offline) {
        // ------------------------------------------------------------
        // 3. Only local has data → push everything
        // ------------------------------------------------------------
        if (!repoHasData) {

          let uploadConfirmed = await get("isNewLedger");
          if (!uploadConfirmed) {
            uploadConfirmed = await new Promise(resolve => showPopupWindow({
              title: currentLang === "en" ? "Upload Local Data?" : "上传本地数据？",
              message:
                currentLang === "en"
                  ? `The GitHub repository "${repoName}" is empty.\n\nDo you want to upload your local data to GitHub?`
                  : `GitHub 仓库 "${repoName}" 是空的。\n\n是否要将本地数据上传到 GitHub？`,
              buttons: [
                {
                  text: currentLang === "en" ? "Cancel" : "取消",
                  primary: true,
                  onClick: () => resolve(false)
                },
                {
                  text: currentLang === "en" ? "Upload" : "上传",
                  onClick: () => resolve(true)
                }
              ],
              onOutsideClick: (overlay) => {} // do nothing
            }));
          }

          if (uploadConfirmed) {
            console.log(`[${repoName}] Only local has data → pushing all entries`);

            await githubUploadFile(repoName, "ledger-data.json", localLedgerData, token);

            settingsMap = await loadLocalJsonData("ledger-settings.json", {});
            await githubUploadFile(repoName, "ledger-settings.json", settingsMap[repoId], token);

            localLogMap[repoId] = [];
            lastSyncedMap[repoId] = Date.now();
            await saveLocalJsonData("localLogMap.json", localLogMap);
            await saveLocalJsonData("lastSyncedMap.json", lastSyncedMap);
            syncedScopes.add(String(repoId));
          }

          await del("isNewLedger");

          completed++;
          updateSyncProgress(Math.round((completed / total) * 100));
          continue;
        };

        // ------------------------------------------------------------
        // 4. Only repo has data, or local was created in a previous version → pull everything
        // ------------------------------------------------------------
        if (repoHasData) {
          const remoteSettings = await githubReadJson(repoName, "ledger-settings.json", token);
          settingsMap = await loadLocalJsonData("ledger-settings.json", {});

          if (remoteSettings.createdAt > settingsMap[repoId].createdAt) {
            console.log(`[${repoName}] Only repo has data → pulling all entries`);

            const cloudLedgerData = await githubReadJson(repoName, `ledger-data.json`, token);
            if (!cloudLedgerData) throw new Error(`Missing ledger data in ${repoName}`);
            assertSyncChangesUnchanged();
            markCloudOverwrite(String(repoId), JSON.stringify(localLedgerData) !== JSON.stringify(cloudLedgerData) || JSON.stringify(settingsMap[repoId]) !== JSON.stringify(remoteSettings));
            localLedgerDataMap[repoId] = cloudLedgerData;

            settingsMap[repoId] = remoteSettings;
            await saveLocalJsonData("ledger-settings.json", settingsMap);
            localLogMap[repoId] = [];
            lastSyncedMap[repoId] = Date.now();
            await saveLocalJsonData("localLedgerDataMap.json", localLedgerDataMap);
            await saveLocalJsonData("localLogMap.json", localLogMap);
            await saveLocalJsonData("lastSyncedMap.json", lastSyncedMap);
            syncedScopes.add(String(repoId));

            completed++;
            updateSyncProgress(Math.round((completed / total) * 100));
            continue;

          } else {
            // ------------------------------------------------------------
            // 5. Both have data → Ask user which version to keep
            // ------------------------------------------------------------
            console.log(`[${repoName}] Both sides have data → merging`);

            const cloudLedgerData = await githubReadJson(repoName, `ledger-data.json`, token);
            if (!cloudLedgerData) throw new Error(`Missing ledger data in ${repoName}`);

            let localSettings = settingsMap[repoId];

            // Compare timestamps
            const sameCreated = localSettings.createdAt === remoteSettings.createdAt;
            const sameUpdated = localSettings.updatedAt === remoteSettings.updatedAt;

            let useCloud;

            if (sameCreated && sameUpdated) {
              const differences = getSyncDifferences(
                { settings: localSettings, entries: localLedgerData },
                { settings: remoteSettings, entries: cloudLedgerData }
              );
              if (differences.length) useCloud = await chooseSyncConflict(`${repoName} · ${currentLang === "zh" ? "账本" : "Ledger"}`, differences);
            } else if (sameCreated) {
              useCloud = !push && remoteSettings.updatedAt > localSettings.updatedAt;
            } else {
              if (push) {
                useCloud = false;
              } else {
                const cloudCreatedStr = new Date(remoteSettings.createdAt).toString();
                const localCreatedStr = new Date(localSettings.createdAt).toString();

                const cloudUpdatedStr = new Date(remoteSettings.updatedAt).toString();
                const localUpdatedStr = new Date(localSettings.updatedAt).toString();

                const createdDiff = highlightDiff(cloudCreatedStr, localCreatedStr);
                const updatedDiff = highlightDiff(cloudUpdatedStr, localUpdatedStr);

                // Build bilingual popup text
                const title =
                  currentLang === "en"
                    ? "Choose Data Source"
                    : "选择数据来源";

                const message =
                  (currentLang === "en"
                    ? "Cloud and Local ledger data both exist."
                    : "云端和本地账本数据同时存在。") +
                  "<br><br>" +
                  `<b>${currentLang === "en" ? "Cloud repository:" : "云端仓库："}</b><br>${repoName}<br><br>` +
                  `<b>${currentLang === "en" ? "Cloud created at:" : "云端创建时间："}</b><br>${createdDiff.a}<br><br>` +
                  `<b>${currentLang === "en" ? "Cloud last updated:" : "云端最后更新时间："}</b><br>${updatedDiff.a}<br><br><br>` +
                  `<b>${currentLang === "en" ? "Local created at:" : "本地创建时间："}</b><br>${createdDiff.b}<br><br>` +
                  `<b>${currentLang === "en" ? "Local last updated:" : "本地最后更新时间："}</b><br>${updatedDiff.b}<br><br>` +

                  (currentLang === "en"
                    ? "Which version do you want to keep?"
                    : "请选择要保留的版本：");

                useCloud = await new Promise(resolve => {
                  showPopupWindow({
                    title,
                    message,
                    buttons: [
                      {
                        text: currentLang === "en" ? "Keep Cloud" : "保留云端数据",
                        onClick: () => resolve(true)
                      },
                      {
                        text: currentLang === "en" ? "Keep Local" : "保留本地数据",
                        onClick: () => resolve(false)
                      }
                    ],
                    onOutsideClick: (overlay) => {} // do nothing
                  });
                });
              }

            }
            if (useCloud === true) {
              assertSyncChangesUnchanged();
              markCloudOverwrite(String(repoId), getSyncDifferences(
                { settings: localSettings, entries: localLedgerData },
                { settings: remoteSettings, entries: cloudLedgerData }
              ).length > 0);
              localLedgerDataMap[repoId] = cloudLedgerData;
              settingsMap[repoId] = remoteSettings;
              await saveLocalJsonData("ledger-settings.json", settingsMap);
            } else if (useCloud === false) {
              settingsMap[repoId] = localSettings;
              await githubUploadFile(repoName, "ledger-settings.json", settingsMap[repoId], token);
              if (token && !repo.skipSync) {
                await githubUploadFile(repoName, "ledger-data.json", localLedgerData, token);
              }
            }

            // Update lastSynced
            lastSyncedMap[repoId] = Date.now();

            completed++;
            updateSyncProgress(Math.round((completed / total) * 100));
          }
        }
      } else {
        if (!token) { // if the above is skipped due to token=null
          completed++;
          updateSyncProgress(Math.round((completed / total) * 100));
        }
      }

    } else { // if skipp
      completed++;
      updateSyncProgress(Math.round((completed / total) * 100));
    }

    settingsMap = await loadLocalJsonData("ledger-settings.json", {});

    // ------------------------------------------------------------
    // Save everything
    // ------------------------------------------------------------
    await saveLocalJsonData("localLedgerDataMap.json", localLedgerDataMap);
    await saveLocalJsonData("localLogMap.json", localLogMap);
    await saveLocalJsonData("lastSyncedMap.json", lastSyncedMap);
    if (token && !offline && (!push || (syncLedgerData && repo.id == repoId))) {
      syncedScopes.add(String(repo.id));
    }
  }
  return syncedScopes;
}

async function githubListFiles(repoName, path, token) {
  const res = await fetch(`https://api.github.com/repos/${repoName}/contents/${path}`, {
    headers: { Authorization: `token ${token}` }
  });

  if (!res.ok) return [];
  const data = await res.json();

  return data
    .filter(item => item.type === "file")
    .map(item => item.name);
}

async function githubReadJson(repoName, path, token) {
  const res = await fetch(`https://api.github.com/repos/${repoName}/contents/${path}`, {
    headers: { Authorization: `token ${token}` }
  });

  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub read failed (${res.status}): ${repoName}/${path}`);

  const data = await res.json();
  assertSyncChangesUnchanged();

  // GitHub may return undefined or empty content
  const decoded = decodeBase64Utf8(data.content || "");

  // An existing but empty or invalid file must not be treated as missing.
  if (!decoded.trim()) throw new Error(`Empty GitHub JSON: ${repoName}/${path}`);

  // ✔ Safe JSON parse
  try {
    return JSON.parse(decoded);
  } catch (e) {
    // File exists but contains invalid JSON
    throw new Error(`Invalid GitHub JSON: ${repoName}/${path}`, { cause: e });
  }
}

function decodeBase64Utf8(b64) {
  if (!b64 || !b64.trim()) {
    return ""; // empty file → empty string
  }

  let binary;
  try {
    binary = atob(b64);
  } catch (e) {
    return ""; // invalid base64 → treat as empty
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return new TextDecoder().decode(bytes);
}

async function downloadFileFromGitHub(repoName, path, token) {
  const url = `https://api.github.com/repos/${repoName}/contents/${path}`;

  const res = await fetch(url, {
    headers: { Authorization: `token ${token}` }
  });

  if (!res.ok) throw new Error(`GitHub download failed (${res.status}): ${repoName}/${path}`);

  const data = await res.json();

  // GitHub returns Base64 content
  const byteCharacters = atob(data.content || "");
  const byteNumbers = new Array(byteCharacters.length);

  for (let i = 0; i < byteCharacters.length; i++) {
    byteNumbers[i] = byteCharacters.charCodeAt(i);
  }

  const byteArray = new Uint8Array(byteNumbers);

  // Infer MIME type from filename
  const ext = path.split(".").pop().toLowerCase();
  const mime =
    ext === "png" ? "image/png" :
      ext === "webp" ? "image/webp" :
        ext === "jpg" || ext === "jpeg" ? "image/jpeg" :
          "application/octet-stream";

  return new Blob([byteArray], { type: mime });
}

async function githubUploadFile(repoName, path, data, token, message = null) {
  const url = `https://api.github.com/repos/${repoName}/contents/${path}`;

  let base64;

  if (data instanceof Blob) {
    base64 = await blobToBase64(data);
  } else if (typeof data === "string") {
    base64 = encodeBase64Utf8(data);
  } else {
    // JSON object
    const json = JSON.stringify(data, null, 2);
    base64 = encodeBase64Utf8(json);
  }

  // Check if file exists → get SHA
  let sha = undefined;
  const getRes = await fetch(url, {
    headers: { Authorization: `token ${token}` }
  });

  if (getRes.ok) {
    const existing = await getRes.json();
    sha = existing.sha;
  } else if (getRes.status !== 404) {
    throw new Error(`GitHub read before upload failed (${getRes.status}): ${repoName}/${path}`);
  }

  // Upload
  const body = {
    message: message || `update ${path}`,
    content: base64,
    ...(sha ? { sha } : {})
  };

  assertSyncChangesUnchanged();
  const putRes = await fetch(url, {
    method: "PUT",
    headers: { Authorization: `token ${token}` },
    body: JSON.stringify(body)
  });

  if (!putRes.ok) {
    throw new Error(`GitHub upload failed (${putRes.status}): ${repoName}/${path}`);
  }
  assertSyncChangesUnchanged();
  if (activeSyncActions) activeSyncActions.add("upload");
}

async function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const base64 = reader.result.split(",")[1]; // remove data:... prefix
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function encodeBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function githubAppendChangeLog(repoName, change, token) {
  const ts = change.timestamp; // use timestamp as filename
  const path = `changelog/${ts}.json`;

  const content = encodeBase64Utf8(JSON.stringify(change, null, 2));

  await fetch(`https://api.github.com/repos/${repoName}/contents/${path}`, {
    method: "PUT",
    headers: {
      Authorization: `token ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      message: `append change log ${ts}`,
      content
    })
  });
}

function hideOfflineBanner() {
  const banner = document.getElementById("offline-banner");
  banner.style.display = "none";
  banner.textContent = "";
  document.documentElement.style.setProperty("--banner-height", "0px");
}

function showOfflineBanner(text) {
  const banner = document.getElementById("offline-banner");
  banner.style.display = "block";   // must be visible to measure
  banner.textContent = text;
  const height = banner.offsetHeight;
  document.documentElement.style.setProperty("--banner-height", height + "px");
}

async function initializePersonalSettings() {
  const defaults = {
    createdAt: Date.now(),
    updatedAt: Date.now(),
    language: currentLang,
    homeImages: [],
    fontsizeDesktop: "",
    fontsizeMobile: "",
    themeColor: "",
    baseCurrency: "CNY",
  };

  await saveLocalJsonData("ledger-personal-settings.json", defaults);
}

async function initializeLedgerSettings(repoId) {
  // Initialize ledger-level settings
  const accounts = {
    cashAccounts: [
      { name: currentLang === "en" ? "Cash" : "现金", icon: "💰", id: crypto.randomUUID(), currency: "CNY", exclude: false, notes: "", "sub-accounts": [] }
    ],
    creditCards: [
      { name: currentLang === "en" ? "Credit Card" : "信用卡", icon: "💳", id: crypto.randomUUID(), currency: "CNY", statementDate: null, dueDate: null, creditLimit: null, exclude: false, notes: "", "sub-accounts": [] }
    ],
    depositoryAccounts: [
      { name: currentLang === "en" ? "Bank Account" : "银行账户", icon: "🏦", id: crypto.randomUUID(), currency: "CNY", exclude: false, notes: "", "sub-accounts": [] }
    ],
    storedValueCards: [
      { name: currentLang === "en" ? "Stored Value Card" : "储值卡", icon: "🎫", id: crypto.randomUUID(), currency: "CNY", cardNumber: null, pin: null, exclude: false, notes: "", "sub-accounts": [] }
    ],
    investmentAccounts: [
      { name: currentLang === "en" ? "Investment Account" : "投资账户", icon: "📈", id: crypto.randomUUID(), currency: "CNY", exclude: false, notes: "", "sub-accounts": [] }
    ],
    loyaltyPrograms: []
  };

  const expenseCategories = [
    {
      primary: currentLang === "en" ? "Shopping" : "购物", icon: "🛍️", secondaries: [
        { name: currentLang === "en" ? "Offline Expenditure" : "线下消费", icon: "🛒" },
        { name: currentLang === "en" ? "Online Shopping" : "网购", icon: "🛒" }
      ]
    },
    {
      primary: currentLang === "en" ? "Travel" : "出行", icon: "🚗", secondaries: [
        { name: currentLang === "en" ? "Public Transit" : "公共交通", icon: "🚇" },
        { name: currentLang === "en" ? "Ride Services" : "网约车", icon: "🚕" },
        { name: currentLang === "en" ? "Fuel Costs" : "燃油费", icon: "⛽" },
        { name: currentLang === "en" ? "Parking Costs" : "停车费", icon: "🅿️" },
        { name: currentLang === "en" ? "Auto Insurance" : "车险", icon: "🚗" },
        { name: currentLang === "en" ? "Vechicle Purchase" : "购车", icon: "🚗" },
        { name: currentLang === "en" ? "Vechicle Repair" : "车辆维修", icon: "🔧" },
        { name: currentLang === "en" ? "Flight & Train Tickets" : "机票/火车票", icon: "✈️" },
        { name: currentLang === "en" ? "Lodging" : "住宿", icon: "🏨" }
      ]
    },
    {
      primary: currentLang === "en" ? "Entertainment" : "娱乐", icon: "🎭", secondaries: [
        { name: currentLang === "en" ? "Music & Films" : "音乐/电影", icon: "🎬" },
        { name: currentLang === "en" ? "Sightseeing" : "观光", icon: "🗺️" }
      ]
    },
    {
      primary: currentLang === "en" ? "Subscriptions" : "订阅", icon: "🔄", secondaries: [
        { name: currentLang === "en" ? "Phone Bills" : "电话费", icon: "📱" },
        { name: currentLang === "en" ? "Streaming" : "流媒体订阅", icon: "📺" }
      ]
    },
    {
      primary: currentLang === "en" ? "Home" : "家庭", icon: "🏡", secondaries: [
        { name: currentLang === "en" ? "Housing" : "住房", icon: "🏠" },
        { name: currentLang === "en" ? "Utilities" : "水电煤气", icon: "💡" },
        { name: currentLang === "en" ? "Home Insurance" : "家财险", icon: "🏠" },
        { name: currentLang === "en" ? "Decoration" : "装修/装饰", icon: "🖼️" }
      ]
    },
    {
      primary: currentLang === "en" ? "Health" : "健康", icon: "🏥", secondaries: [
        { name: currentLang === "en" ? "Hospitals & Clinics" : "医院/诊所", icon: "🏥" },
        { name: currentLang === "en" ? "Medication" : "药品", icon: "💊" },
        { name: currentLang === "en" ? "Health Insurance Premiums" : "医疗保险费", icon: "🛡️" }
      ]
    },
    {
      primary: currentLang === "en" ? "Public Fees" : "公共费用", icon: "🏛️", secondaries: [
        { name: currentLang === "en" ? "Tuition & Exams" : "学费/考试费", icon: "🎓" },
        { name: currentLang === "en" ? "Tax Payment" : "税款", icon: "🧾" },
        { name: currentLang === "en" ? "Pension Contribution" : "养老金缴纳", icon: "🪙" },
        { name: currentLang === "en" ? "Professional Expenses" : "职业相关费用", icon: "🏛️" }
      ]
    },
    {
      primary: currentLang === "en" ? "Personal Spending" : "个人消费", icon: "💇", secondaries: [
        { name: currentLang === "en" ? "Haircut" : "理发", icon: "💇" },
        { name: currentLang === "en" ? "Laundry" : "洗衣", icon: "🧺" }
      ]
    },
    {
      primary: currentLang === "en" ? "Gifts & Investments" : "礼金与投资", icon: "💸", secondaries: [
        { name: currentLang === "en" ? "Outgoing Transfer" : "转账支出", icon: "💸" },
        { name: currentLang === "en" ? "Gifts" : "礼物", icon: "🎁" },
        { name: currentLang === "en" ? "Donations" : "捐赠", icon: "🎁" },
        { name: currentLang === "en" ? "Insurance Payments" : "保险缴费", icon: "💵" },
        { name: currentLang === "en" ? "Investment Loss" : "投资亏损", icon: "📉" }
      ]
    }
  ];

  const incomeCategories = [
    {
      primary: currentLang === "en" ? "Professional Income" : "职业收入", icon: "💼", secondaries: [
        { name: currentLang === "en" ? "Pay" : "工资", icon: "💵" },
        { name: currentLang === "en" ? "Scholarships & Awards" : "奖学金/奖金", icon: "🏅" }
      ]
    },
    {
      primary: currentLang === "en" ? "Floating Income" : "浮动收入", icon: "🎉", secondaries: [
        { name: currentLang === "en" ? "Investment Earnings" : "投资收益", icon: "📈" },
        { name: currentLang === "en" ? "Giveaways" : "赠品/抽奖", icon: "🎉" },
        { name: currentLang === "en" ? "Red Packet Receipts" : "红包收入", icon: "🧧" }
      ]
    },
    {
      primary: currentLang === "en" ? "Refunds" : "退款", icon: "💰", secondaries: [
        { name: currentLang === "en" ? "Tax Credits" : "税务退还", icon: "💰" },
        { name: currentLang === "en" ? "Reimbursement" : "报销", icon: "↩️" },
        { name: currentLang === "en" ? "Insurance Payout" : "保险理赔", icon: "💰" }
      ]
    },
    {
      primary: currentLang === "en" ? "Pocket Money" : "零用钱", icon: "🪙", secondaries: [
        { name: currentLang === "en" ? "Incoming Transfer" : "转账收入", icon: "💰" }
      ]
    }
  ];

  const collections = [
    { name: currentLang === "en" ? "Food & Drinks" : "餐饮", icon: "🍽️" },
    { name: currentLang === "en" ? "Life Expenditure" : "生活支出", icon: "🧩" },
    { name: currentLang === "en" ? "Housing" : "住房", icon: "🏡" },
    { name: currentLang === "en" ? "Pay" : "工资", icon: "💵" },
    { name: currentLang === "en" ? "Scholarships & Awards" : "奖学金/奖金", icon: "🏅" },
    { name: currentLang === "en" ? "Tax-Free Investments" : "免税投资", icon: "📈" },
    { name: currentLang === "en" ? "Taxable Investments" : "应税投资", icon: "📈" },
    { name: currentLang === "en" ? "Gifts" : "礼物", icon: "🎁" },
    { name: currentLang === "en" ? "Medical Expenses" : "医疗支出", icon: "🏥" },
    { name: currentLang === "en" ? "Transportation" : "交通", icon: "🚗" },
    { name: currentLang === "en" ? "Travel Expenses" : "旅行支出", icon: "✈️" },
    { name: currentLang === "en" ? "Entertainment" : "娱乐", icon: "🎭" },
    { name: currentLang === "en" ? "Phone Bills" : "电话费", icon: "📱" },
    { name: currentLang === "en" ? "Electronic Devices" : "电子设备", icon: "💻" },
    { name: currentLang === "en" ? "Subscriptions" : "订阅", icon: "🔄" },
    { name: currentLang === "en" ? "Pension" : "养老金", icon: "💰" },
    { name: currentLang === "en" ? "Tax & Credits" : "税费与抵扣", icon: "🧾" },
    { name: currentLang === "en" ? "Public Fees" : "公共费用", icon: "🏛️" },
    { name: currentLang === "en" ? "Incoming Transfer" : "转账收入", icon: "💰" },
    { name: currentLang === "en" ? "Outgoing Transfer" : "转账支出", icon: "💸" },
    { name: currentLang === "en" ? "Refunds" : "退款", icon: "🔄" },
    { name: currentLang === "en" ? "Work Expenses" : "工作支出", icon: "💼" }
  ];

  const subjects = [
    { name: currentLang === "en" ? "Myself" : "自己", icon: "🙂" },
    { name: currentLang === "en" ? "Partner" : "伴侣", icon: "❤️" },
    { name: currentLang === "en" ? "Children" : "子女", icon: "🧒" },
    { name: currentLang === "en" ? "Parents" : "父母", icon: "👨‍👩‍👦" },
    { name: currentLang === "en" ? "Family" : "家庭", icon: "👪" },
    { name: currentLang === "en" ? "Friends" : "朋友", icon: "🧑‍🤝‍🧑" },
    { name: currentLang === "en" ? "Neighbourhood" : "邻里", icon: "🏘️" }
  ];

  const firstAccountType = Object.keys(accounts)[0];
  const firstAccount = accounts[firstAccountType][0];

  const firstExpensePrimary = expenseCategories[0];
  const firstIncomePrimary = incomeCategories[0];

  // For transfer defaults, pick the second account type if available
  const secondAccountType = Object.keys(accounts)[1] || firstAccountType;
  const secondAccount = accounts[secondAccountType][0] || firstAccount;

  const defaults = {
    expense: {
      accountType: firstAccountType,
      account: firstAccount.name,
      accountIcon: firstAccount.icon,
      primary: firstExpensePrimary.primary,
      primaryIcon: firstExpensePrimary.icon,
      secondary: firstExpensePrimary.secondaries[0].name,
      secondaryIcon: firstExpensePrimary.secondaries[0].icon,
      subject: subjects[0].name,
      subjectIcon: subjects[0].icon,
      collection: collections[0].name,
      collectionIcon: collections[0].icon
    },

    income: {
      accountType: firstAccountType,
      account: firstAccount.name,
      accountIcon: firstAccount.icon,
      primary: firstIncomePrimary.primary,
      primaryIcon: firstIncomePrimary.icon,
      secondary: firstIncomePrimary.secondaries[0].name,
      secondaryIcon: firstIncomePrimary.secondaries[0].icon,
      subject: subjects[0].name,
      subjectIcon: subjects[0].icon,
      collection: collections[0].name,
      collectionIcon: collections[0].icon
    },

    transfer: {
      fromType: firstAccountType,
      fromAccount: firstAccount.name,
      fromAccountIcon: firstAccount.icon,
      toType: secondAccountType,
      toAccount: secondAccount.name,
      toAccountIcon: secondAccount.icon
    },

    balance: {
      accountType: firstAccountType,
      account: firstAccount.name,
      accountIcon: firstAccount.icon
    }
  };

  const ledgerSettings = {
    createdAt: Date.now(),
    updatedAt: Date.now(),
    accounts,
    "expense-categories": expenseCategories,
    "income-categories": incomeCategories,
    collections,
    subjects,
    defaults,
    "tags": {},
  };

  // Save ledger settings locally
  settingsMap = await loadLocalJsonData("ledger-settings.json", {});
  settingsMap[repoId] = ledgerSettings;
  await saveLocalJsonData("ledger-settings.json", settingsMap);

  // Save DB + settings
  localLedgerDataMap[repoId] = {};   // empty entries array
  localLogMap[repoId] = [];

  await saveLocalJsonData("localLedgerDataMap.json", localLedgerDataMap);
  await saveLocalJsonData("localLogMap.json", localLogMap);
}

async function init() {
  window.scrollTo(0, 0);

  let t = translations[currentLang];

  // Load token
  token = await loadLocalJsonData("github_token.json", null);

  const loginBtn = document.getElementById("login-btn");
  if (token) {
    // Logged in → show Logout
    loginBtn.textContent = t.logout;
    loginBtn.onclick = logout;
  } else {
    // Not logged in → show Login
    loginBtn.textContent = t.loginWithGitHub;
    loginBtn.onclick = () => {
      window.location.href = "/api/auth/login";
    };
  }

  localLedgerDataMap = await loadLocalJsonData("localLedgerDataMap.json", {});
  localLogMap = await loadLocalJsonData("localLogMap.json", {});
  lastSyncedMap = await loadLocalJsonData("lastSyncedMap.json", {});
  settingsMap = await loadLocalJsonData("ledger-settings.json", {});

  // Load local repo selections
  selectedRepos = await loadLocalJsonData("selectedRepos.json", null);

  if (!selectedRepos) { // if not logged in, and if local data not exist, create new
    let ledgerRepos;

    ledgerRepos = [
      {
        id: "local",
        name: currentLang === "zh" ? "本地账本" : "Local Ledger",
        ownerId: "local"
      }
    ];

    selectedRepos = {
      ledgerRepos,
      activeLedgerRepo: ledgerRepos[0]
    };

    await saveLocalJsonData("selectedRepos.json", selectedRepos);

    await initializePersonalSettings();
    await initializeLedgerSettings(ledgerRepos[0].id);
  }

  window.currentUserLogin = selectedRepos.activeLedgerRepo.name; // for local ledger

  const pendingDeleteMode = await get("pendingDelete"); // this is a flag for account deletion
  if (pendingDeleteMode === "account" || pendingDeleteMode === "data") {
    const params = new URLSearchParams(window.location.search);

    if (params.get("deleteMode") === "1") {
      await performAccountDeletion(pendingDeleteMode); // pendingDelete variable is cleared when deleting localStorage
      return;

    } else {
      await del("pendingDelete"); // clear this variable to cancel delete account
    }
  }

  initializePendingSyncBubble();

  // UI updates
  document.getElementById("home-nav").style.display = "flex";

  // Apply profile settings
  const personal = await loadLocalJsonData("ledger-personal-settings.json", null);
  baseCurrency = supportedCurrencies.includes(personal.baseCurrency) ? personal.baseCurrency : "CNY";
  exchangeRateCache = await loadLocalJsonData("exchange-rates.json", {});
  const currencySelect = document.getElementById("base-currency-select");
  currencySelect.classList.add("currency-select");
  supportedCurrencies.forEach(currency => currencySelect.add(new Option(formatCurrencyLabel(currency), currency)));
  currencySelect.value = baseCurrency;
  document.getElementById("exchange-rate-toggle").onclick = () => {
    const list = document.getElementById("exchange-rate-list");
    list.hidden = !list.hidden;
    updateExchangeRateToggle();
  };
  currencySelect.onchange = async () => {
    const previous = baseCurrency;
    try {
      const settings = await loadLocalJsonData("ledger-personal-settings.json", null);
      settings.baseCurrency = currencySelect.value;
      settings.updatedAt = nextSyncTimestamp(settings.updatedAt ?? 0);
      await saveLocalJsonData("ledger-personal-settings.json", settings);
      baseCurrency = currencySelect.value;
      exchangeRateRequest = null;
      queueSyncChange({ syncPersonalSettings: true }, `更改本位币：${baseCurrency}`, `Changed base currency: ${baseCurrency}`);
      updateExchangeRateStatus();
      void getExchangeRates(baseCurrency);
    } catch (error) {
      console.error("Failed to save base currency", error);
      baseCurrency = previous;
      currencySelect.value = previous;
      showStatusMessage(currentLang === "zh" ? "保存本位币失败" : "Failed to save base currency", "error");
    }
  };
  updateExchangeRateStatus();
  if (personal.language) {
    currentLang = personal.language;
    setLanguage(currentLang, false); // do not sync to cloud
  }
  renderPendingSyncBubble();
  void getExchangeRates(baseCurrency);

  if (isMobileBrowser()) {
    if (personal.fontsizeMobile) {
      document.documentElement.style.setProperty("--font-size", personal.fontsizeMobile);
    }
  } else {
    if (personal.fontsizeDesktop) {
      document.documentElement.style.setProperty("--font-size", personal.fontsizeDesktop);
    }
  }

  if (personal.themeColor) {
    applyThemeColor(personal.themeColor)
  }

  if (personal.colorScheme) {
    setColorScheme(personal.colorScheme, false); // do not sync to cloud
    document.getElementById("color-scheme-select").value = personal.colorScheme;
  }

  // ✅ Load main app
  showPage("home", "Xiaoxin's Ledger App");

  let user;
  let ledgerRepos;

  // retrieve github data after page is shown
  if (token) {
    try {
      const res = await fetch("https://api.github.com/user", {
        headers: { Authorization: `token ${token}` }
      });
      if (!res.ok) throw new Error(`GitHub user request failed (${res.status})`);
      user = await res.json();
      if (!user.login) throw new Error("GitHub returned an invalid user");

      const repoResponse = await fetch("https://api.github.com/user/repos?visibility=private", {
        headers: { Authorization: `token ${token}` }
      });
      if (!repoResponse.ok) throw new Error(`GitHub repository request failed (${repoResponse.status})`);
      const repos = await repoResponse.json();
      if (!Array.isArray(repos)) throw new Error("GitHub returned an invalid repository list");
      ledgerRepos = repos.filter(r => r.permissions?.push);
    } catch (error) {
      console.error("GitHub startup check failed:", error);
      offline = true;
      showOfflineBanner(currentLang === "zh"
        ? "无法连接 GitHub，未上传的改动仍保存在本地。"
        : "Cannot connect to GitHub. Unsynced changes remain on this device.");
      return;
    }

    offline = false;
    hideOfflineBanner();
  }

  if (token && !offline) {
    window.currentUserLogin = user.login;
    window.currentUserId = user.id;

    function validateLocalSelectedRepos(ledgerRepos) {
      const incompatible = [];

      if (!selectedRepos ||
        !Array.isArray(selectedRepos.ledgerRepos) ||
        selectedRepos.ledgerRepos.length === 0) {
        return { valid: false, incompatible: [] };
      }

      const validIds = new Set(ledgerRepos.map(r => r.id));

      for (const repo of selectedRepos.ledgerRepos) {
        // If user chose to skip syncing this repo → ignore it
        if (repo.skipSync) continue;

        // Otherwise validate normally
        if (!validIds.has(repo.id)) {
          incompatible.push(repo);
        }
      }

      return {
        valid: incompatible.length === 0,
        incompatible
      };
    }

    // if the local repos have repo Ids that don't exist in Github, ask user to select repos and merge
    const { valid, incompatible } = validateLocalSelectedRepos(ledgerRepos);

    if (!valid) {
      console.log("Selected repos invalid — showing merge UI");

      // incompatible = list of repos like:
      // [{ id: "local 1", name: "Local Ledger 1", ownerId: "local" }, ...]

      showRepoSelectionAndMergeRepos(ledgerRepos, incompatible);
      return;
    }
  }

  // Load ALL ledger DBs
  let startupSyncFinished = true;
  if (token) {
    startupSyncFinished = await runTrackedSync();
  } else {
    await smartSync(selectedRepos, token);
  }

  for (const repo of startupSyncFinished && !localStorage.getItem(syncGuardKey) ? selectedRepos.ledgerRepos : []) {
    if (!settingsMap[repo.id]?.accounts || !localLedgerDataMap[repo.id]) continue;
    const result = migrateTransactionAccountIds(repo.id);
    if (result.changed || result.accountsChanged) {
      settingsMap[repo.id].updatedAt = Math.max(Date.now(), (settingsMap[repo.id].updatedAt || 0) + 1);
      await saveLocalJsonData("ledger-settings.json", settingsMap);
      await saveLocalJsonData("localLedgerDataMap.json", localLedgerDataMap);
      queueSyncChange({ repoId: repo.id }, "更新账目中的账户 ID", "Updated account IDs in entries");
      if (result.generatedIds.some(id => !findAccountById(repo.id, id)) ||
          result.links.some(({ entryKey, field, id }) => localLedgerDataMap[repo.id]?.[entryKey]?.[field] !== id)) {
        console.error("Transaction account ID migration was overwritten during sync", repo.id);
        alert(currentLang === "zh"
          ? "账户 ID 更新在同步时被云端数据覆盖，请检查同步状态后重启应用。"
          : "Account ID updates were overwritten during sync. Check sync status and restart the app.");
      }
    }
    if (result.unresolved) {
      console.warn(`Ledger ${repo.id}: ${result.unresolved} transaction account references could not be matched.`);
      showStatusMessage(currentLang === "zh"
        ? `有 ${result.unresolved} 个交易账户无法唯一匹配，请检查账户和交易。`
        : `${result.unresolved} transaction account references could not be uniquely matched. Check your accounts and transactions.`, "error", 8000);
    }
  }

  // re-render home page using the synced data
  renderAlertCenter();
  updateKanbanRow("presetToday", 0, getDateRange('today')); // to distinguish from any "Today" kanban that user defines
  updateKanbanRow({ en: "This Month", zh: "本月" }[currentLang], 1, getDateRange('thisMonth'));
  updateKanbanRow({ en: "This Year", zh: "本年" }[currentLang], 2, getDateRange('thisYear'));
  updateKanbanRow("presetUpcoming", 3, getDateRange('upcoming'));

  // Initialize household selector
  initLedgerSelector();
  toggleLedgerFormRows();

  const creditCards = getAllCreditCardAccounts();
  showDueNotification(creditCards);
}

init();

function getAllCreditCardAccounts() {
  const result = [];

  for (const repoId in settingsMap) {
    const repoSettings = settingsMap[repoId];
    if (!repoSettings?.accounts) continue;

    const ccList = repoSettings.accounts.creditCards;
    if (Array.isArray(ccList)) {
      for (const acc of ccList) {
        result.push({ account: acc, repoId });
      }
    }
  }

  return result;
}

async function showDueNotification(accounts) {
  const allowed = await requestNotificationPermission();
  if (!allowed) return;

  const { dueSoon, overdue } = getDueSummary(accounts);

  if (dueSoon.length === 0 && overdue.length === 0) return;

  let body = "";

  if (overdue.length > 0) {
    body += `Overdue: ${overdue.length} account(s)\n`;
  }

  if (dueSoon.length > 0) {
    body += `Due within 7 days: ${dueSoon.length} account(s)\n`;
  }

  new Notification("Credit Card Summary", {
    body,
    icon: "/icons/creditcard.png"
  });
}

function getDueSummary(accounts) {
  const dueSoon = [];
  const overdue = [];

  for (const { account: acc, repoId } of accounts) {
    if (!acc.statementDate || !acc.dueDate) continue;

    const today = getTodayInTimeZone(acc.timeZoneOffset);
    const { cycleStart, dueDate } = getCycleDates(acc.statementDate, acc.dueDate, acc.timeZoneOffset, today);
    const paid = isCyclePaid(repoId, "creditCards", acc.id, cycleStart);

    if (paid) continue;

    const days = (dueDate - today) / 86400000;

    if (days < 0) {
      overdue.push({ acc, daysPast: -days });
    } else if (days <= 7) {
      dueSoon.push({ acc, daysLeft: days });
    }
  }

  return { dueSoon, overdue };
}

async function requestNotificationPermission() {
  if (!("Notification" in window)) return false;

  if (Notification.permission === "granted") return true;

  if (Notification.permission !== "denied") {
    const result = await Notification.requestPermission();
    return result === "granted";
  }

  return false;
}

// if (navigator.serviceWorker.controller) {
//   navigator.serviceWorker.controller.postMessage({ type: "UPDATE_CACHE" });
// }

async function logout() {
  let pendingChanges;
  try {
    pendingChanges = readPendingChanges();
  } catch (error) {
    console.error("Cannot preserve pending changes when logging out:", error);
    showStatusMessage(currentLang === "zh" ? "无法读取待同步记录，已取消退出登录。" : "Cannot read pending changes; logout was cancelled.", "error", 8000);
    return;
  }
  await deleteLocalJsonData("github_token.json");
  token = null;
  renderPendingSyncBubble();
  await deleteLocalJsonData("selectedRepos.json");

  let ledgerRepos = [];

  // Convert ALL keys to local IDs
  const oldIds = Object.keys(localLedgerDataMap);

  if (oldIds.length > 0) {
    if (oldIds.length === 1) {
      // Single local repo
      const newId = "local";

      renameKey(localLedgerDataMap, oldIds[0], newId);
      renameKey(localLogMap, oldIds[0], newId);
      renameKey(lastSyncedMap, oldIds[0], newId);
      renameKey(settingsMap, oldIds[0], newId);
      pendingChanges.forEach(change => {
        if (change.scope === oldIds[0]) change.scope = newId;
        if (change.scope === "grocery" && change.repoId === oldIds[0]) change.repoId = newId;
      });

      ledgerRepos = [
        { id: newId, name: "Local Ledger", ownerId: newId }
      ];

    } else {
      // Multiple local repos → number them
      oldIds.forEach((oldId, index) => {
        const newId = `local ${index + 1}`;

        renameKey(localLedgerDataMap, oldId, newId);
        renameKey(localLogMap, oldId, newId);
        renameKey(lastSyncedMap, oldId, newId);
        renameKey(settingsMap, oldId, newId);
        pendingChanges.forEach(change => {
          if (change.scope === oldId) change.scope = newId;
          if (change.scope === "grocery" && change.repoId === oldId) change.repoId = newId;
        });
      });

      ledgerRepos = oldIds.map((_, index) => ({
        id: `local ${index + 1}`,
        name: `Local Ledger ${index + 1}`,
        ownerId: `local ${index + 1}`
      }));
    }
  }

  await saveLocalJsonData("localLedgerDataMap.json", localLedgerDataMap);
  await saveLocalJsonData("localLogMap.json", localLogMap);
  await saveLocalJsonData("lastSyncedMap.json", lastSyncedMap);
  await saveLocalJsonData("ledger-settings.json", settingsMap);
  await saveLocalJsonData("selectedRepos.json", {
    ledgerRepos,
    activeLedgerRepo: ledgerRepos[0]
  });

  try {
    localStorage.setItem(pendingSyncKey, JSON.stringify(pendingChanges));
  } catch (error) {
    console.error("Failed to update pending changes after logout:", error);
    showStatusMessage(currentLang === "zh" ? "已退出登录，但无法更新待同步记录，请检查浏览器存储。" : "Logged out, but pending changes could not be updated. Check browser storage.", "error", 8000);
    return;
  }

  window.location.href = "/";
}

function renameKey(obj, oldKey, newKey) {
  if (oldKey === newKey) return;
  obj[newKey] = obj[oldKey];
  delete obj[oldKey];
}

function toggleLedgerFormRows() {
  // Hide the form row if only one ledger
  const repoCount = selectedRepos.ledgerRepos.length;
  if (repoCount === 1) {
    document.querySelectorAll('[id$="-household-form-row"]').forEach(row => {
      row.style.display = "none";
    });
  } else {
    document.querySelectorAll('[id$="-household-form-row"]').forEach(row => {
      row.style.display = "flex";
    });
  }
}

function timeAgo(rawTime) {
  const now = Date.now();
  const past = new Date(rawTime).getTime();
  const diff = Math.floor((now - past) / 1000); // seconds

  if (currentLang === "zh") {
    if (diff < 60) return `${diff} 秒前`;
    const minutes = Math.floor(diff / 60);
    if (minutes < 60) return `${minutes} 分钟前`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} 小时前`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days} 天前`;
    const weeks = Math.floor(days / 7);
    if (weeks < 4) return `${weeks} 周前`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months} 个月前`;
    const years = Math.floor(days / 365);
    return `${years} 年前`;
  } else { // English
    if (diff < 60) return `${diff} seconds ago`;
    const minutes = Math.floor(diff / 60);
    if (minutes < 60) return `${minutes} minutes ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} hours ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days} days ago`;
    const weeks = Math.floor(days / 7);
    if (weeks < 4) return `${weeks} weeks ago`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months} months ago`;
    const years = Math.floor(days / 365);
    return `${years} years ago`;
  }
}

document.getElementById("display-last-synced").addEventListener("click", async () => {
  const t = translations[currentLang];
  const container = document.getElementById("last-synced-text");

  // toggle
  if (container.innerHTML.trim() !== "") {
    container.innerHTML = "";
    return;
  }

  const notes = document.createElement("div");
  notes.style.color = "var(--muted)";
  notes.style.fontStyle = "italic";
  container.appendChild(notes);

  // -------------------------------
  // ⭐ Skipped ledgers (unchanged)
  // -------------------------------
  const skippedLedgers = selectedRepos?.ledgerRepos?.filter(r => r.skipSync) || [];
  if (skippedLedgers.length > 0) {
    const msg = document.createElement("div");
    msg.style.marginBottom = "0.8em";

    // Localized header
    const header = document.createElement("div");
    header.style.fontStyle = "italic";
    header.style.color = "var(--muted)";
    header.textContent =
      currentLang === "en"
        ? "The following ledgers are stored locally only because you have chosen to skip their syncing:"
        : "以下账本因您选择跳过同步而仅存储在本地：";
    msg.appendChild(header);

    // List skipped ledgers
    const list = document.createElement("ul");
    list.style.margin = "0.4em 0 0.8em 1.2em";
    list.style.padding = "0";
    list.style.color = "var(--muted)";

    skippedLedgers.forEach(r => {
      const li = document.createElement("li");
      li.textContent = r.name;
      list.appendChild(li);
    });

    msg.appendChild(list);

    // Warning
    const warn = document.createElement("div");
    warn.style.fontStyle = "italic";
    warn.style.color = "var(--warning, #d9534f)";
    warn.style.marginBottom = "0.8em";
    warn.textContent =
      currentLang === "en"
        ? "Warning: Local-only data will be lost if the browser clears site data (cache, cookies, storage)."
        : "警告：如果浏览器清除网站数据（缓存、Cookie、本地存储），这些仅存储在本地的账本将会丢失。";
    msg.appendChild(warn);

    // Instruction
    const note = document.createElement("div");
    note.id = "last-synced-notes";
    note.textContent =
      currentLang === "en"
        ? "To sync these ledgers, log out and re‑login, then select a GitHub repo to merge the local data into."
        : "如需同步这些账本，请先退出登录并重新登录，然后选择一个 GitHub 仓库以合并本地数据。";
    msg.appendChild(note);

    container.appendChild(msg);
  }

  // -------------------------------
  // ⭐ Load new timestamp sources
  // -------------------------------
  settingsMap = await loadLocalJsonData("ledger-settings.json", {});
  lastSyncedMap = await loadLocalJsonData("lastSyncedMap.json", {});

  // -------------------------------
  // ⭐ Display timestamps for ALL repos
  // -------------------------------
  for (const repo of selectedRepos.ledgerRepos) {
    const repoId = repo.id;
    const repoName = repo.name;

    // Local timestamps
    const localSettings = settingsMap[repoId] || {};
    const localCreated = localSettings.createdAt
      ? new Date(localSettings.createdAt).toLocaleString()
      : (currentLang === "en" ? "N/A" : "无");

    const localUpdated = localSettings.updatedAt
      ? new Date(localSettings.updatedAt).toLocaleString()
      : (currentLang === "en" ? "N/A" : "无");

    const localUpdatedAgo = localSettings.updatedAt
      ? timeAgo(localSettings.updatedAt)
      : "";

    // Cloud timestamps (only if online + authenticated)
    let remoteSettings = null;
    if (token && !offline) {
      try {
        remoteSettings = await githubReadJson(repoName, "ledger-settings.json", token);
      } catch (err) {
        console.error("Failed to load cloud settings for", repoName, err);
      }
    }

    const cloudCreated = remoteSettings?.createdAt
      ? new Date(remoteSettings.createdAt).toLocaleString()
      : (currentLang === "en" ? "N/A" : "无");

    const cloudUpdated = remoteSettings?.updatedAt
      ? new Date(remoteSettings.updatedAt).toLocaleString()
      : (currentLang === "en" ? "N/A" : "无");

    const cloudUpdatedAgo = remoteSettings?.updatedAt
      ? timeAgo(remoteSettings.updatedAt)
      : "";

    // Last synced timestamp
    const lastSynced = lastSyncedMap[repoId];
    const lastSyncedFormatted = lastSynced
      ? new Date(lastSynced).toLocaleString()
      : (currentLang === "en" ? "Never synced" : "从未同步");

    const lastSyncedAgo = lastSynced ? timeAgo(lastSynced) : "";

    // -------------------------------
    // ⭐ Render block (same structure as original)
    // -------------------------------
    const block = document.createElement("div");
    block.className = "last-synced-entry";
    block.style.marginBottom = "1em";

    block.innerHTML = `
      <div><strong>${repoName}</strong></div>

      <div style="margin-left: 1.2em;">
        ${currentLang === "en" ? "Local updated:" : "本地更新时间："}
        <span style="color: var(--muted); font-style: italic;">
          ${localUpdatedAgo ? localUpdatedAgo + " · " : ""}
        </span>
        ${localUpdated}
      </div>

      <div style="margin-left: 1.2em;">
        ${currentLang === "en" ? "Cloud updated:" : "云端更新时间："}
        <span style="color: var(--muted); font-style: italic;">
          ${cloudUpdatedAgo ? cloudUpdatedAgo + " · " : ""}
        </span>
        ${cloudUpdated}
      </div>

      <div style="margin-left: 1.2em;">
        ${currentLang === "en" ? "Last synced:" : "上次同步时间："}
        <span style="color: var(--muted); font-style: italic;">
          ${lastSyncedAgo ? lastSyncedAgo + " · " : ""}
        </span>
        ${lastSyncedFormatted}
      </div>
    `;

    container.appendChild(block);
  }
});

document.getElementById("display-local-storage").addEventListener("click", async () => {
  const t = translations[currentLang];
  const container = document.getElementById("local-storage-text");

  // Toggle: hide if already visible
  if (container.innerHTML.trim() !== "") {
    container.innerHTML = "";
    return;
  }

  const notes = document.createElement("div");
  notes.style.color = "var(--muted)";
  notes.style.fontStyle = "italic";
  container.appendChild(notes);

  // Check browser support
  if (navigator.storage && navigator.storage.estimate) {
    const { usage, quota } = await navigator.storage.estimate();

    const blank = document.createElement("div");
    blank.style.height = "0.8em";
    container.appendChild(blank);

    const block = document.createElement("div");
    block.className = "local-storage-entry";

    const usedMB = (usage / 1024 / 1024).toFixed(2);
    const quotaMB = (quota / 1024 / 1024).toFixed(2);

    block.innerHTML = `
      <div style="margin-left: 1.2em;">
        Used: ${usedMB} MB<br>
        Quota: ${quotaMB} MB
      </div>
    `;

    container.appendChild(block);

  } else {
    notes.textContent = "Local storage usage is not available.";
  }
});

function getFormattedTime() {
  const now = new Date();

  const localTime = now.toLocaleString(currentLang, {
    weekday: 'long',
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZoneName: "short"
  })

  return {
    rawTime: now.getTime(),
    formattedTime: localTime
  };
}

function setCurrentTime(button, subWorkspace) {
  const now = new Date();

  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const hh = String(now.getHours()).padStart(2, "0");
  const min = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");

  const prefix = getDatePrefix(now);

  if (!subWorkspace.inputTransactionTimeRaw) {
    subWorkspace.inputTransactionTimeRaw = {};
  }
  subWorkspace.inputTransactionTimeRaw.yyyy = Number(yyyy);
  subWorkspace.inputTransactionTimeRaw.mm = Number(mm);
  subWorkspace.inputTransactionTimeRaw.dd = Number(dd);
  subWorkspace.inputTransactionTimeRaw.hh = Number(hh);
  subWorkspace.inputTransactionTimeRaw.min = Number(min);
  subWorkspace.inputTransactionTimeRaw.ss = Number(ss);

  subWorkspace.inputTransactionTime = `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;

  button.textContent = `${prefix}${yyyy}-${mm}-${dd} ${hh}:${min}`;
  button.dataset.value = now.toISOString();
}

function setDefaultLedger(button, subWorkspace) {
  // Set default if workspace is empty
  transactionTypes.forEach(type => {
    if (!subWorkspace[type]) {
      subWorkspace[type] = {};
    }

    if (!subWorkspace[type].repoId) {
      subWorkspace[type].repoId = selectedRepos.ledgerRepos[0]?.id;
    }
  });

  let inputRepoId = subWorkspace[subWorkspace.inputType].repoId;

  button.textContent = selectedRepos.ledgerRepos[0]?.name;
  button.dataset.value = inputRepoId;
}

function setDefaultCategory(button, subWorkspace) {
  const inputType = subWorkspace.inputType;
  const repoId = subWorkspace[inputType].repoId;

  const settings = settingsMap[repoId];   // ledger settings for this repo

  // Set default if workspace is empty, or loading values and look for icons
  transactionTypes.forEach(type => {
    if (["expense", "income"].includes(type)) {
      // transfer and balance types do not have a category

      if (!subWorkspace[type]) {
        subWorkspace[type] = {};
      }

      if (!subWorkspace[type].primaryCategory) {
        const def = settings.defaults[type];    // defaults for expense/income/transfer/balance

        subWorkspace[type].primaryCategory = def.primary;
        subWorkspace[type].secondaryCategory = def.secondary;
      }
    }
  });

  if (["expense", "income"].includes(subWorkspace.inputType)) {
    // transfer and balance types do not have a category

    const cats = settings[inputType + "-categories"];

    // Build primary list
    const primaryList = cats.map(cat => ({
      icon: cat.icon || "",
      name: cat.primary || ""
    }));

    // Build secondary map
    const secondaryMap = {};
    cats.forEach(cat => {
      secondaryMap[cat.primary] = Object.entries(cat.secondaries || {}).map(
        ([name, data]) => ({
          icon: data.icon || "",
          name
        })
      );
    });

    const currentPrimary = subWorkspace[inputType].primaryCategory;
    const primaryExists = primaryList.some(p => p.name === currentPrimary);

    if (!primaryExists) {
      const def = settings.defaults[inputType];

      // Restore defaults
      subWorkspace[inputType].primaryCategory = def.primary;
      subWorkspace[inputType].secondaryCategory = def.secondary;
    }

    const { primaryIcon, secondaryIcon } = getCategoryIcon(repoId, inputType, subWorkspace[inputType].primaryCategory, subWorkspace[inputType].secondaryCategory);
    subWorkspace[inputType].primaryCategoryIcon = primaryIcon;
    subWorkspace[inputType].secondaryCategoryIcon = secondaryIcon;

    subWorkspace[inputType].catInnerHTML = `${subWorkspace[inputType].primaryCategory} &gt; ${subWorkspace[inputType].secondaryCategory}`;

    button.innerHTML = subWorkspace[inputType].catInnerHTML;

    // Prepare category columns
    const primaryCol = categorySelector.querySelector(".primary-col");
    const secondaryCol = categorySelector.querySelector(".secondary-col");

    createList(primaryCol, primaryList);
    ScrollToSelectItem(primaryCol, subWorkspace[inputType].primaryCategory);

    updateSecondaryColumn(button, subWorkspace, secondaryCol);
    ScrollToSelectItem(secondaryCol, subWorkspace[inputType].secondaryCategory);
  }
}

function findSelectedAccount(repoId, accountType, accountName, allowContainer = true) {
  const settings = settingsMap[repoId];   // ledger settings for this repo
  const accountsRoot = settings.accounts;

  // -----------------------------------------------------
  // If accountType is null → search ALL account types
  // -----------------------------------------------------
  if (!accountType) {
    for (const typeKey of accountTypes) {
      const result = findSelectedAccount(repoId, typeKey, accountName, false);
      if (result) return result;
    }
    if (allowContainer) {
      for (const typeKey of accountTypes) {
        const result = findSelectedAccount(repoId, typeKey, accountName);
        if (result) return result;
      }
    }
    return null; // not found anywhere
  }

  // -----------------------------------------------------
  // Normal behavior: search within a specific accountType
  // -----------------------------------------------------
  const accountsByType = accountsRoot[accountType];
  if (!accountsByType) return null;

  // Accounts with children are containers, not transaction accounts.
  for (const acc of accountsByType) {
    const subs = acc["sub-accounts"] || [];
    const sub = subs.find(sa => sa.name === accountName);

    if (sub) {
      return {
        type: accountType,
        account: sub,
        parent: acc
      };
    }
  }

  const top = accountsByType.find(acc =>
    !(acc["sub-accounts"] || []).length && acc.name === accountName
  );
  if (top) {
    return { type: accountType, account: top, parent: null };
  }

  // Keep old defaults visible so the user can replace an invalid container selection.
  const container = allowContainer && accountsByType.find(acc => acc.name === accountName);
  if (container) return { type: accountType, account: container, parent: null };

  return null;
}

function findAccountById(repoId, id) {
  if (!id) return null;
  const found = [];
  for (const type of accountTypes) {
    for (const account of settingsMap[repoId].accounts[type] || []) {
      if (account.id === id) found.push({ type, account, parent: null });
      for (const sub of account["sub-accounts"] || []) {
        if (sub.id === id) found.push({ type, account: sub, parent: account });
      }
    }
  }
  return found.length === 1 ? found[0] : null;
}

function resolveWorkspaceAccount(repoId, info, defaultType, defaultName) {
  if (info?.account?.id) return findAccountById(repoId, info.account.id) || info;
  if (info?.unresolved) return info;
  return findSelectedAccount(repoId, info?.type, info?.account?.name)
    || findSelectedAccount(repoId, defaultType, defaultName);
}

function setDefaultAccount(button, subWorkspace) {
  const t = translations[currentLang];

  const inputType = subWorkspace.inputType;
  const repoId = subWorkspace[inputType].repoId;

  const settings = settingsMap[repoId];   // ledger settings for this repo

  // Set default if workspace is empty
  transactionTypes.forEach(type => {
    if (!subWorkspace[type]) {
      subWorkspace[type] = {};
    }

    const def = settings.defaults[type];    // defaults for expense/income/transfer/balance

    if (["expense", "income", "balance"].includes(type)) {
      // these types have one account
      if (!subWorkspace[type].accountInfo) {
        subWorkspace[type].accountInfo = findSelectedAccount(subWorkspace[type].repoId, def.accountType, def.account)
      }
    }

    if (type === "transfer") {
      // this type has two accounts

      // FROM ACCOUNT
      if (!subWorkspace.transfer.fromAccountInfo) {
        subWorkspace.transfer.fromAccountInfo = findSelectedAccount(subWorkspace.transfer.repoId, def.fromType, def.fromAccount);
      }

      // TO ACCOUNT
      if (!subWorkspace.transfer.toAccountInfo) {
        subWorkspace.transfer.toAccountInfo = findSelectedAccount(subWorkspace.transfer.repoId, def.toType, def.toAccount);
      }

      if (subWorkspace.transfer.fromAccountInfo.account.currency === subWorkspace.transfer.toAccountInfo.account.currency) {
        subWorkspace.transfer.sameCurrency = true;
      } else {
        subWorkspace.transfer.sameCurrency = false;
      }
    }
  });

  // Prepare account column
  const accountTypeCol = accountSelector.querySelector(".primary-col");
  const accountCol = accountSelector.querySelector(".secondary-col");

  const def = settings.defaults[inputType];    // defaults for expense/income/transfer/balance

  if (["expense", "income", "balance"].includes(inputType)) {
    const accountTypeList = accountTypes.map(type => t[type]);

    // If accountInfo is missing, initialize it using defaults
    if (!subWorkspace[inputType].accountInfo) {
      subWorkspace[inputType].accountInfo = findSelectedAccount(repoId, def.accountType, def.account);
    } else {
      subWorkspace[inputType].accountInfo = resolveWorkspaceAccount(repoId, subWorkspace[inputType].accountInfo, def.accountType, def.account);
    }

    // Extract account info
    const info = subWorkspace[inputType].accountInfo;
    const accountObj = info.account;
    const accountName = accountObj.name;
    const accountIcon = accountObj.icon || "";
    const accountCurrency = accountObj.currency;

    subWorkspace[inputType].accountInnerHTML = `${accountName} (${accountCurrency})`;

    button.innerHTML = subWorkspace[inputType].accountInnerHTML;

    createList(accountTypeCol, accountTypeList);
    ScrollToSelectItem(accountTypeCol, t[subWorkspace[inputType].accountInfo.type]);

    updateSecondaryColumn(button, subWorkspace, accountCol);
    ScrollToSelectItem(accountCol, `${subWorkspace[inputType].accountInfo.name} (${subWorkspace[inputType].accountInfo.currency})`);
  }

  if (inputType === "transfer") {
    const allAccounts = [];

    accountTypes.forEach(typeKey => {
      const accountsOfType = settings.accounts[typeKey] || [];

      accountsOfType.forEach(acc => {
        const subs = acc["sub-accounts"] || [];

        if (subs.length > 0) {
          // Add each sub-account
          subs.forEach(sub => {
            allAccounts.push({
              id: sub.id,
              icon: sub.icon,
              name: `${sub.name} (${sub.currency})`,
              currency: sub.currency,
              parent: acc.name,
              type: typeKey
            });
          });
        } else {
          // Add the main account
          allAccounts.push({
            id: acc.id,
            icon: acc.icon,
            name: `${acc.name} (${acc.currency})`,
            currency: acc.currency,
            parent: null,
            type: typeKey
          });
        }
      });
    });

    subWorkspace[inputType].fromAccountInfo = resolveWorkspaceAccount(repoId, subWorkspace[inputType].fromAccountInfo, def.fromType, def.fromAccount);
    const from = subWorkspace.transfer.fromAccountInfo.account;
    const fromIcon = from.icon || "";
    const fromName = from.name;
    const fromCurrency = from.currency;

    subWorkspace.transfer.fromAccountInnerHTML = `${fromName} (${fromCurrency})`;

    subWorkspace[inputType].toAccountInfo = resolveWorkspaceAccount(repoId, subWorkspace[inputType].toAccountInfo, def.toType, def.toAccount);
    const to = subWorkspace.transfer.toAccountInfo.account;
    const toIcon = to.icon || "";
    const toName = to.name;
    const toCurrency = to.currency;

    subWorkspace.transfer.toAccountInnerHTML = `${toName} (${toCurrency})`;

    button[0].innerHTML = subWorkspace[inputType].fromAccountInnerHTML;
    button[1].innerHTML = subWorkspace[inputType].toAccountInnerHTML;

    createList(accountTypeCol, allAccounts);
    ScrollToSelectItem(accountTypeCol, `${subWorkspace[inputType].fromAccountInfo.name} (${subWorkspace[inputType].fromAccountInfo.currency})`);

    createList(accountCol, allAccounts);
    ScrollToSelectItem(accountTypeCol, `${subWorkspace[inputType].toAccountInfo.name} (${subWorkspace[inputType].toAccountInfo.currency})`);
  }
}

function setDefaultSubject(button, subWorkspace) {
  const inputType = subWorkspace.inputType;
  const repoId = subWorkspace[inputType].repoId;

  const settings = settingsMap[repoId];   // ledger settings for this repo

  // Initialize workspace for each type
  transactionTypes.forEach(type => {
    if (["expense", "income"].includes(type)) {
      const def = settings.defaults[type];    // defaults for expense/income/transfer/balance

      // Set default subject if missing
      if (!subWorkspace[inputType].subject) {
        subWorkspace[inputType].subject = def.subject;
      }
    }
  });

  const def = settings.defaults[inputType];

  if (["expense", "income"].includes(inputType)) {
    const subjects = settings.subjects;
    const currentSubject = subWorkspace[inputType].subject;
    const subjectExists = subjects.some(s => s.name === currentSubject);

    if (!subjectExists) {
      // Restore defaults
      subWorkspace[inputType].subject = def.subject;
    }

    const subject = subjects.find(acc => acc.name === subWorkspace[inputType].subject);
    subWorkspace[inputType].subjectIcon = subject.icon

    subWorkspace[inputType].subjectInnerHTML = `${subWorkspace[inputType].subject}`;

    // Update button
    button.innerHTML = subWorkspace[inputType].subjectInnerHTML;

    // Prepare subject column
    const subjectCol = subjectSelector.querySelector(".subject-col");

    createList(subjectCol, subjects);
    ScrollToSelectItem(subjectCol, subWorkspace[inputType].subject);
  }
}

function setDefaultCollection(button, subWorkspace) {
  const inputType = subWorkspace.inputType;
  const repoId = subWorkspace[inputType].repoId;

  const settings = settingsMap[repoId];   // ledger settings for this repo

  // Initialize workspace for each type
  transactionTypes.forEach(type => {
    if (["expense", "income"].includes(type)) {
      const def = settings.defaults[type];    // defaults for expense/income/transfer/balance

      // Set default collection if missing
      if (!subWorkspace[inputType].collection) {
        subWorkspace[inputType].collection = def.collection;
      }
    }
  });

  const def = settings.defaults[inputType];

  if (["expense", "income"].includes(inputType)) {
    const collections = settings.collections;
    const currentCollection = subWorkspace[inputType].collection;
    const collectionExists = collections.some(c => c.name === currentCollection);

    if (!collectionExists) {
      // Restore defaults
      subWorkspace[inputType].collection = def.collection;
    }

    const collection = collections.find(acc => acc.name === subWorkspace[inputType].collection);
    subWorkspace[inputType].collectionIcon = collection.icon

    subWorkspace[inputType].collectionInnerHTML = `${subWorkspace[inputType].collection}`;

    // Update button
    button.innerHTML = subWorkspace[inputType].collectionInnerHTML;

    // Prepare collection column
    const collectionCol = collectionSelector.querySelector(".collection-col");

    createList(collectionCol, collections);
    ScrollToSelectItem(collectionCol, subWorkspace[inputType].collection);
  }
}

const wrapper = document.getElementById("transaction-wrapper");
const tabButtons = document.querySelectorAll(".tab-btn");

const navScrollPairs = [
  [document.getElementById("home-nav"), document.querySelector("#home-page > .scroll")],
  [document.getElementById("transaction-nav"), document.querySelector("#transaction-page > .scroll")]
];

function updateNavScrollPadding() {
  navScrollPairs.forEach(([nav, scroll]) => {
    const overlap = nav.getClientRects().length
      ? Math.max(0, scroll.getBoundingClientRect().bottom - nav.getBoundingClientRect().top)
      : 0;
    const value = `${overlap}px`;
    if (scroll.style.getPropertyValue("--nav-overlap") !== value) {
      scroll.style.setProperty("--nav-overlap", value);
    }
  });
}

const navScrollResizeObserver = new ResizeObserver(updateNavScrollPadding);
navScrollPairs.forEach(([nav, scroll]) => {
  navScrollResizeObserver.observe(nav);
  navScrollResizeObserver.observe(scroll);
});
window.addEventListener("resize", updateNavScrollPadding);
updateNavScrollPadding();

function vibrate(ms) {
  if (typeof navigator.vibrate === "function") { // checks whether the browser supports vibration
    navigator.vibrate(ms); // milliseconds
  }
}

function switchTab(index, mode = 'manual') {
  const subWorkspace = getRenderedTransactionWorkspace();

  const inputType = transactionTypes[index];
  subWorkspace.inputTypeIndex = index;
  subWorkspace.inputType = inputType;

  if (mode === 'manual') {
    wrapper.style.transition = `transform 0.3s ease`;
    vibrate(30); // milliseconds
  } else {
    wrapper.style.transition = `none`;
  }

  wrapper.style.transform = `translateX(-${index * 105}%)`; // this includes the 5% gap in class .transaction-wrapper

  // Update active button
  tabButtons.forEach(btn => btn.classList.remove("active"));
  tabButtons[index].classList.add("active");

  // Find the active tab container
  const activeTab = document.querySelectorAll(".transaction-page")[index];
  const activeForm = inputType + "-form";

  // household
  const householdEl = activeTab.querySelector(`#${activeForm} .selector-button[data-type='household']`);
  setDefaultLedger(householdEl, subWorkspace);

  // category
  if (["expense", "income"].includes(inputType)) {
    let categoryBtn = activeTab.querySelector(`#${activeForm} .selector-button[data-type='category']`);
    setDefaultCategory(categoryBtn, subWorkspace);
  }

  // account and amount
  if (["expense", "income", "balance"].includes(inputType)) {
    let accountBtn = activeTab.querySelector(`#${activeForm} .selector-button[data-type='account']`);
    setDefaultAccount(accountBtn, subWorkspace);

    let amountBtn = activeTab.querySelector(`#${activeForm} .amount-button`);
    let calculationBtn = activeTab.querySelector(`#${activeForm} .calculation`);
    if (subWorkspace.amount == null) {
      subWorkspace.amount = 0;
      subWorkspace.calculation = "";
    }
    amountBtn.textContent = subWorkspace.amount.toFixed(2);
    calculationBtn.textContent = subWorkspace.calculation;

  } else { // for transfer
    let fromAccountBtn = activeTab.querySelector(`#${activeForm} .selector-button[data-type='fromAccount']`);
    let toAccountBtn = activeTab.querySelector(`#${activeForm} .selector-button[data-type='toAccount']`);
    setDefaultAccount([fromAccountBtn, toAccountBtn], subWorkspace);

    // update both simple amount and exchange amount
    let amountBtn = activeTab.querySelector(`#${activeForm} .amount-button`);
    let calculationBtn = activeTab.querySelector(`#${activeForm} .calculation`);
    if (subWorkspace.amount == null) {
      subWorkspace.amount = 0;
      subWorkspace.calculation = "";
    }
    amountBtn.textContent = subWorkspace.amount.toFixed(2);
    calculationBtn.textContent = subWorkspace.calculation;

    let fromAmountBtn = document.getElementById('transfer-from-amount');
    let fromCalculationBtn = document.getElementById('transfer-from-calculation');
    fromAmountBtn.textContent = subWorkspace.amount.toFixed(2);
    fromCalculationBtn.textContent = subWorkspace.calculation;

    let toAmountBtn = document.getElementById('transfer-to-amount');
    let toCalculationBtn = document.getElementById('transfer-to-calculation');
    if (subWorkspace.transfer.toAmount == null) {
      subWorkspace.transfer.toAmount = 0;
      subWorkspace.transfer.toCalculation = "";
    }
    toAmountBtn.textContent = subWorkspace.transfer.toAmount.toFixed(2);
    toCalculationBtn.textContent = subWorkspace.transfer.toCalculation;

    const fromLabel = document.getElementById("exchange-rate-from-label");
    const toLabel = document.getElementById("exchange-rate-to-label");
    fromLabel.textContent = subWorkspace.transfer.fromExchangeRate;
    toLabel.textContent = subWorkspace.transfer.toExchangeRate;

    let fromCurrency = subWorkspace.transfer.fromAccountInfo.account.currency;
    let toCurrency = subWorkspace.transfer.toAccountInfo.account.currency;

    if (fromCurrency === toCurrency) {
      subWorkspace.transfer.sameCurrency = true;

      document.getElementById("simple-transfer-amount-row").style.display = "block";
      document.getElementById("exchange-transfer-amount-row").style.display = "none";
    } else {
      subWorkspace.transfer.sameCurrency = false;

      document.getElementById("transfer-from-currency").textContent = fromCurrency;
      document.getElementById("transfer-to-currency").textContent = toCurrency;

      document.getElementById("simple-transfer-amount-row").style.display = "none";
      document.getElementById("exchange-transfer-amount-row").style.display = "grid";
    }
  }

  if (openSelector === "amount") {
    const amountRow = inputType === "transfer" && !subWorkspace.transfer.sameCurrency
      ? document.getElementById("exchange-transfer-from-amount-row")
      : activeTab.querySelector(".amount-row");
    lastButton?.classList.remove("amount-active");
    lastButton = amountRow;
    lastButton.classList.add("amount-active");
  }

  // datetime
  const datetimeEl = activeTab.querySelector(`#${activeForm} .selector-button[data-type='datetime']`);
  const [yyyy, mm, dd, hh, min, ss] = parseDateFromString(subWorkspace.inputTransactionTime);

  if (!subWorkspace.inputTransactionTimeRaw) {
    subWorkspace.inputTransactionTimeRaw = {};
  }
  subWorkspace.inputTransactionTimeRaw.yyyy = Number(yyyy);
  subWorkspace.inputTransactionTimeRaw.mm = Number(mm);
  subWorkspace.inputTransactionTimeRaw.dd = Number(dd);
  subWorkspace.inputTransactionTimeRaw.hh = Number(hh);
  subWorkspace.inputTransactionTimeRaw.min = Number(min);
  subWorkspace.inputTransactionTimeRaw.ss = Number(ss);

  const dateObj = makeLocalDate(yyyy, mm, dd, hh, min, subWorkspace.inputTransactionTimeRaw.ss);
  const prefix = getDatePrefix(dateObj);
  datetimeEl.textContent = `${prefix}${String(yyyy).padStart(4, "0")}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")} ${String(hh).padStart(2, "0")}:${String(min).padStart(2, "0")}`;

  // subject
  if (["expense", "income"].includes(inputType)) {
    const subjectEl = activeTab.querySelector(`#${activeForm} .selector-button[data-type='subject']`);
    setDefaultSubject(subjectEl, subWorkspace);

    // collection
    const collectionEl = activeTab.querySelector(`#${activeForm} .selector-button[data-type='collection']`);
    setDefaultCollection(collectionEl, subWorkspace);
  }

  // tag input
  const tagInputEl = activeTab.querySelector(`#${activeForm} .tag-input`);
  if (subWorkspace.tagInput !== undefined) {
    tagInputEl.value = subWorkspace.tagInput;
  } else {
    tagInputEl.value = ""; // reset
  }

  if (!Array.isArray(subWorkspace.tags)) {
    subWorkspace.tags = [];
  }

  addTag(subWorkspace.tags, subWorkspace);

  const group = activeTab.querySelector(`#${activeForm} .item-group`);
  // Remove existing rows
  group.querySelectorAll(".item-row, .item-price-characters, .item-suggestions").forEach(r => r.remove());
  // Cache the add button ONCE
  const addBtn = group.querySelector("button[id$='add-item-btn']");

  // merchant
  const merchantEl = activeTab.querySelector(`#${activeForm} input[id$='merchant-input']`);
  merchantEl.value = subWorkspace.merchant;

  // item rows
  if (Array.isArray(subWorkspace.items) && subWorkspace.items.length > 0) {
    // Insert restored rows
    subWorkspace.items.forEach(item => {
      const row = createItemRow(
        item.name || "",
        item.unitPrice ?? item.unit_price ?? "",
        item.price ?? item.total ?? ""
      );

      group.insertBefore(row, addBtn);
    });
  } else {
    const row = createItemRow("", "", "");
    group.insertBefore(row, addBtn);
  }

  // notes
  if (subWorkspace.notes !== undefined) {
    const notesEl = activeTab.querySelector(`#${activeForm} textarea[id$='notes']`);
    notesEl.value = subWorkspace.notes;
  }
}

/* Parse datetime from string */
function parseDateFromString(string) {
  const text = removeDatePrefix(string);

  const [datePart, timePart] = text.split(" ");
  const [y, m, d] = datePart.split("-").map(Number);
  const [h, min, ss] = timePart.split(":").map(Number);

  return [y, m, d, h, min, ss];
}

// Button click
tabButtons.forEach(btn => {
  btn.addEventListener("click", () => {
    switchTab(parseInt(btn.dataset.index), 'manual');
  });
});

// Swipe support
let startX = 0;
let endX = 0;

wrapper.addEventListener("touchstart", e => {
  if (e.target.closest("input, textarea, [contenteditable], .account-entries-grouping")) return;

  // do not add preventDefault otherwise the selectors won't show!
  // e.preventDefault();   // stop the browser from scrolling the page
  startX = e.touches[0].clientX;
});

wrapper.addEventListener("touchend", e => {
  if (e.target.closest("input, textarea, [contenteditable]")) return;

  const subWorkspace = getRenderedTransactionWorkspace();

  const inputType = subWorkspace.inputType;
  const inputTypeIndex = transactionTypes.indexOf(inputType);

  // do not add preventDefault otherwise the selectors won't show!
  // e.preventDefault();   // stop the browser from scrolling the page
  endX = e.changedTouches[0].clientX;
  let diff = startX - endX;

  if (Math.abs(diff) > 50) {
    if (diff > 0 && inputTypeIndex < (tabButtons.length - 1)) switchTab(inputTypeIndex + 1, 'manual');
    if (diff < 0 && inputTypeIndex > 0) switchTab(inputTypeIndex - 1, 'manual');
  }

  startX = 0;
  endX = 0;
});

document.querySelectorAll('.form-row input, .form-row textarea').forEach(input => {
  input.addEventListener('focus', () => {
    document.querySelectorAll('.form-row.active')
      .forEach(row => row.classList.remove('active'));

    input.closest('.form-row')?.classList.add('active');
  });
});

// Loop through each tag input container
document.querySelectorAll(".tag-input-container").forEach(container => {
  const input = container.querySelector("input");
  const button = container.querySelector("button");
  const suggestionsDiv = container.querySelector(".tag-suggestions");

  function renderSuggestions() {
    const text = input.value.trim();
    suggestionsDiv.innerHTML = "";

    if (text.length === 0) return;

    const subWorkspace = getRenderedTransactionWorkspace();

    const inputType = subWorkspace.inputType;
    const repoId = subWorkspace[inputType].repoId;
    const settings = settingsMap[repoId];

    const tags = settings.tags;

    Object.keys(tags).forEach(tag => {
      if (tag && tag.toLowerCase().includes(text.toLowerCase())) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "tag-suggestion-btn";
        btn.textContent = tag;

        btn.addEventListener("pointerdown", event => event.preventDefault());
        btn.addEventListener("click", () => {
          if (!Array.isArray(subWorkspace.tags)) {
            subWorkspace.tags = [];
          }
          if (!subWorkspace.tags.includes(tag)) {
            subWorkspace.tags.push(tag);
            addTag(tag, subWorkspace);
          }

          input.value = null;
          suggestionsDiv.innerHTML = "";
        });

        suggestionsDiv.appendChild(btn);
      }
    });
  }

  input.addEventListener("input", () => {
    autoSave();
    if (document.activeElement === input) renderSuggestions();
  });
  input.addEventListener("focus", renderSuggestions);
  input.addEventListener("click", renderSuggestions);
  input.addEventListener("focusout", event => {
    if (!suggestionsDiv.contains(event.relatedTarget)) suggestionsDiv.innerHTML = "";
  });
  suggestionsDiv.addEventListener("focusout", event => {
    if (event.relatedTarget !== input && !suggestionsDiv.contains(event.relatedTarget)) {
      suggestionsDiv.innerHTML = "";
    }
  });

  // Add button handler
  button.addEventListener("click", () => {
    const newTag = input.value.trim();
    if (!newTag) return;

    const subWorkspace = getRenderedTransactionWorkspace();

    if (!Array.isArray(subWorkspace.tags)) {
      subWorkspace.tags = [];
    }
    if (subWorkspace.tags.includes(newTag)) {
      return; // do nothing
    }

    subWorkspace.tags.push(newTag);
    addTag(newTag, subWorkspace);
    input.value = null;
    suggestionsDiv.innerHTML = "";
  });
});

function addTag(tag, subWorkspace) {
  // Find the form container
  const form = document.getElementById(`${subWorkspace.inputType}-form`);
  if (!form) return;

  // Find the .tagged div inside this form
  const container = form.querySelector('.tagged');
  if (!container) return;

  // Helper to create a single tag element
  function createTagElement(tagValue) {
    const tagEl = document.createElement('div');
    tagEl.className = 'tag';

    tagEl.innerHTML = `
      <span>${tagValue}</span>
      <button class="delete-tag">×</button>
    `;

    // Delete behavior
    tagEl.querySelector('.delete-tag').addEventListener('click', () => {
      // Remove from UI
      tagEl.remove();

      // Remove from data model
      const index = subWorkspace.tags.indexOf(tagValue);
      if (index !== -1) {
        subWorkspace.tags.splice(index, 1);
      }
    });

    return tagEl;
  }

  // If tag is an array → clear and render all
  if (Array.isArray(tag)) {
    container.innerHTML = ""; // clear UI

    tag.forEach(t => {
      const tagEl = createTagElement(t);
      container.appendChild(tagEl);
    });

    return;
  }

  // Otherwise tag is a single string → append one
  const tagEl = createTagElement(tag);
  container.appendChild(tagEl);
}

let saveTimer = null;

function autoSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveItemsNotesToWorkspace();
  }, 150);
}

function flushAutoSave() {
  if (saveTimer === null) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  saveItemsNotesToWorkspace();
}

// Loop through each merchant input container
document.querySelectorAll(".merchant-input-container").forEach(container => {
  const input = container.querySelector("input");
  const suggestionsDiv = container.querySelector(".merchant-suggestions");

  function renderSuggestions() {
    const text = input.value.trim();
    suggestionsDiv.innerHTML = "";

    if (text.length === 0) return;

    const subWorkspace = getRenderedTransactionWorkspace();

    const inputType = subWorkspace.inputType;
    const repoId = subWorkspace[inputType].repoId;
    const settings = settingsMap[repoId];

    const merchants = settings.merchants ?? [];

    Object.keys(merchants).forEach(merchant => {
      if (merchant && merchant.toLowerCase().includes(text.toLowerCase())) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "merchant-suggestion-btn";
        btn.textContent = merchant;

        btn.addEventListener("pointerdown", event => event.preventDefault());
        btn.addEventListener("click", () => {
          input.value = merchant;
          suggestionsDiv.innerHTML = "";
          saveItemsNotesToWorkspace();
        });

        suggestionsDiv.appendChild(btn);
      }
    });
  }

  input.addEventListener("input", () => {
    autoSave();
    if (document.activeElement === input) renderSuggestions();
  });
  input.addEventListener("focus", renderSuggestions);
  input.addEventListener("click", renderSuggestions);
  input.addEventListener("focusout", event => {
    if (!suggestionsDiv.contains(event.relatedTarget)) suggestionsDiv.innerHTML = "";
  });
  suggestionsDiv.addEventListener("focusout", event => {
    if (event.relatedTarget !== input && !suggestionsDiv.contains(event.relatedTarget)) {
      suggestionsDiv.innerHTML = "";
    }
  });
});

function findLedgerItemSuggestions(entries, index, query) {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const names = Object.keys(index).filter(name => name.toLowerCase().includes(needle));
  const records = [];
  for (const name of names) {
    for (const entryId of index[name]) {
      const entry = entries[entryId];
      if (!entry || !Array.isArray(entry.items)) continue;
      entry.items.forEach((item, itemIndex) => {
        if (String(item?.name ?? "").trim() === name) {
          records.push({ name: name.toLowerCase(), item, entry, entryId, itemIndex });
        }
      });
    }
  }
  records.sort((a, b) => String(b.entry.transactionTime || "").localeCompare(String(a.entry.transactionTime || "")) ||
    b.entryId.localeCompare(a.entryId) || b.itemIndex - a.itemIndex);
  const distinctNames = new Set(records.map(record => record.name));
  if (distinctNames.size === 1) return records.slice(0, 5);
  const seen = new Set();
  return records.filter(record => {
    if (seen.has(record.name)) return false;
    seen.add(record.name);
    return true;
  }).slice(0, 5);
}

function renderItemSuggestions(row, nameInput, unitInput, priceInput) {
  const existing = row.nextElementSibling;
  if (existing?.classList.contains("item-suggestions")) existing.remove();
  if (!nameInput.value.trim()) return;
  const ws = getRenderedTransactionWorkspace();
  const repoId = ws[ws.inputType]?.repoId;
  const entries = localLedgerDataMap?.[repoId];
  const settings = settingsMap?.[repoId];
  if (!entries || !settings) {
    showStatusMessage(currentLang === "zh" ? "无法读取账本条目建议。" : "Cannot read ledger item suggestions.", "error");
    return;
  }
  const matches = findLedgerItemSuggestions(entries, settings.items ?? {}, nameInput.value);
  if (!matches.length) return;
  const suggestions = document.createElement("div");
  suggestions.className = "item-suggestions";
  for (const { item, entry } of matches) {
    const name = String(item.name ?? "").trim();
    const unit = String(item.unitPrice ?? item.unit_price ?? "");
    const price = String(item.price ?? item.item_total ?? "");
    const date = String(entry.transactionTime || "").split(" ")[0];
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = [
      name, unit || "—", price || "—", date
    ].filter(Boolean).join(" · ");
    button.addEventListener("pointerdown", event => event.preventDefault());
    button.addEventListener("click", () => {
      nameInput.value = name;
      unitInput.value = unit;
      priceInput.value = price;
      nameInput.focus();
      suggestions.remove();
      if (row.nextElementSibling?.classList.contains("item-suggestions")) row.nextElementSibling.remove();
      saveItemsNotesToWorkspace();
    });
    suggestions.appendChild(button);
  }
  suggestions.addEventListener("focusout", event => {
    if (event.relatedTarget !== nameInput && !suggestions.contains(event.relatedTarget)) suggestions.remove();
  });
  row.insertAdjacentElement("afterend", suggestions);
}

function createItemRow(nameValue = "", unitValue = "", priceValue = "") {
  const t = translations[currentLang];

  const row = document.createElement("div");
  row.className = "item-row";

  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.className = "item-name";
  nameInput.placeholder = t.item;
  nameInput.value = nameValue;

  const unitInput = document.createElement("input");
  unitInput.type = "text";
  unitInput.className = "item-unit-price";
  unitInput.placeholder = t.unitPrice;
  unitInput.value = unitValue;

  const priceInput = document.createElement("input");
  priceInput.type = "text";
  priceInput.className = "item-price";
  priceInput.placeholder = t.totalPrice;
  priceInput.value = priceValue;

  row.appendChild(nameInput);
  row.appendChild(unitInput);
  row.appendChild(priceInput);

  function attachAutoSave(input) {
    input.addEventListener("input", () => {
      autoSave();
      const characters = row.nextElementSibling;
      if (input === priceInput && characters?.classList.contains("item-price-characters")) {
        characters.hidden = /[×xX]/.test(priceInput.value);
      }
    });

    input.addEventListener('focus', () => { // also highlight the row when focusing on any input
      document.querySelectorAll('.form-row.active')
        .forEach(row => row.classList.remove('active'));

      input.closest('.form-row')?.classList.add('active');
    });
  }

  attachAutoSave(nameInput);
  attachAutoSave(unitInput);
  attachAutoSave(priceInput);
  nameInput.addEventListener("focus", () => renderItemSuggestions(row, nameInput, unitInput, priceInput));
  nameInput.addEventListener("click", () => renderItemSuggestions(row, nameInput, unitInput, priceInput));
  nameInput.addEventListener("input", () => {
    if (document.activeElement === nameInput) renderItemSuggestions(row, nameInput, unitInput, priceInput);
  });
  nameInput.addEventListener("focusout", event => {
    const suggestions = row.nextElementSibling;
    if (suggestions?.classList.contains("item-suggestions") && !suggestions.contains(event.relatedTarget)) {
      suggestions.remove();
    }
  });

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "delete-btn";
  deleteBtn.textContent = t.delete;

  row.appendChild(deleteBtn);

  let isTouching = false;

  row.addEventListener("contextmenu", e => {
    if (isTouching) {
      // Mobile long-press → allow normal behavior
      return;
    }

    // Desktop right-click → show deletee.preventDefault();
    e.preventDefault();
    e.stopPropagation();  // stop the event from bubbling up to parent elements
    row.classList.add("show-delete"); // reveal delete button
  });

  row.addEventListener("click", e => {
    e.stopPropagation();  // stop the event from bubbling up to parent elements
    // only hide if clicking outside the delete button
    if (!e.target.classList.contains("delete-btn")) {
      row.classList.remove("show-delete");
    }
  });

  // Swipe detection
  let startX = 0;
  row.addEventListener("touchstart", e => {
    e.stopPropagation();  // stop the event from bubbling up to parent elements
    startX = e.touches[0].clientX;
    isTouching = true;
  });
  row.addEventListener("touchend", e => {
    e.stopPropagation();  // stop the event from bubbling up to parent elements
    const endX = e.changedTouches[0].clientX;
    const diff = startX - endX;
    if (diff > 50) {
      row.classList.add("show-delete");   // swipe left
    } else if (diff < -50) {
      row.classList.remove("show-delete"); // swipe right
    }
    setTimeout(() => isTouching = false, 50); // small delay so contextmenu (if fired) still sees isTouching = true
  });

  deleteBtn.addEventListener("click", () => {
    if (row.nextElementSibling?.classList.contains("item-price-characters") ||
        row.nextElementSibling?.classList.contains("item-suggestions")) row.nextElementSibling.remove();
    row.remove();
    saveItemsNotesToWorkspace();
  });

  return row;
}

function saveItemsNotesToWorkspace() {
  const subWorkspace = getRenderedTransactionWorkspace();

  let index = subWorkspace.inputTypeIndex;
  const inputType = transactionTypes[index];

  // Find the active tab container
  const activeTab = document.querySelectorAll(".transaction-page")[index];
  const activeForm = inputType + "-form";

  // Save tag inputs
  const tagInputEl = activeTab.querySelector(`#${activeForm} .tag-input`);
  subWorkspace.tagInput = tagInputEl?.value || "";

  // Save merchant
  const merchantEl = activeTab.querySelector(`#${activeForm} .merchant-input`);
  subWorkspace.merchant = merchantEl?.value || "";

  // Save item rows
  const group = activeTab.querySelector(`#${activeForm} .item-group`);
  const rows = group.querySelectorAll(".item-row");

  subWorkspace.items = Array.from(rows).map(row => ({
    name: row.querySelector(".item-name")?.value || "",
    unitPrice: row.querySelector(".item-unit-price")?.value || "",
    price: row.querySelector(".item-price")?.value || ""
  }));

  // Save notes (general textarea)
  const notesEl = activeTab.querySelector(`#${activeForm} .transaction-notes`);
  subWorkspace.notes = notesEl?.value || "";
}

// Attach to all add-item buttons
document.querySelectorAll("button[id$='add-item-btn']").forEach(addBtn => {
  addBtn.addEventListener("click", () => {
    const group = addBtn.closest(".item-group");
    const newRow = createItemRow();
    group.insertBefore(newRow, addBtn);
    saveItemsNotesToWorkspace();
  });
});

// Upgrade any existing rows in HTML
document.querySelectorAll(".item-row").forEach(row => {
  const name = row.querySelector(".item-name")?.value || "";
  const unit = row.querySelector(".item-unit-price")?.value || "";
  const price = row.querySelector(".item-price")?.value || "";

  const upgraded = createItemRow(name, unit, price);
  row.replaceWith(upgraded);
});

document.addEventListener("focusin", e => {
  const row = e.target.closest(".item-row");
  if (!row) return;

  const name = row.querySelector(".item-name");
  const unit = row.querySelector(".item-unit-price");
  const price = row.querySelector(".item-price");

  if (e.target === unit) {
    name.style.flex = "3";
    unit.style.flex = "2";
    price.style.flex = "1";
  }

  if (e.target === price) {
    name.style.flex = "3";
    unit.style.flex = "1";
    price.style.flex = "2";
    if (!row.nextElementSibling?.classList.contains("item-price-characters")) {
      const characters = document.createElement("div");
      characters.className = "item-price-characters";
      characters.hidden = /[×xX]/.test(price.value);
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = currentLang === "zh" ? "插入 × 表示数量" : "Insert × to indicate quantity";
      button.setAttribute("aria-label", currentLang === "zh" ? "在总价前插入数量符号" : "Insert quantity symbol before total price");
      button.addEventListener("pointerdown", event => event.preventDefault());
      button.addEventListener("click", () => {
        price.value = `×${price.value}`;
        price.focus();
        price.setSelectionRange(1, 1);
        characters.hidden = true;
        autoSave();
      });
      button.addEventListener("focusout", event => {
        if (event.relatedTarget !== price) characters.remove();
      });
      characters.appendChild(button);
      row.insertAdjacentElement("afterend", characters);
    }
  }
});

document.addEventListener("focusout", e => {
  const row = e.target.closest(".item-row");
  if (!row) return;

  const name = row.querySelector(".item-name");
  const unit = row.querySelector(".item-unit-price");
  const price = row.querySelector(".item-price");

  const characters = row.nextElementSibling;
  if (e.target === price && characters?.classList.contains("item-price-characters") &&
      !characters.contains(e.relatedTarget)) {
    characters.remove();
  }

  // Reset to default flex values
  name.style.flex = "4";
  unit.style.flex = "1";
  price.style.flex = "1";
});

document.querySelectorAll("textarea.transaction-notes").forEach(textarea => {
  textarea.addEventListener("input", function () {
    this.style.height = "auto";
    this.style.height = this.scrollHeight + "px";

    autoSave();
  });
});

function determineTransactionIsThisYear(transactionTime) {
  // Determine if a date belongs in this month
  // Extract YYYY
  const entryYear = transactionTime.slice(0, 4);

  // Current YYYY
  const now = new Date();
  const currentYear = String(now.getFullYear());

  const isThisYear = entryYear === currentYear;

  return isThisYear
}

function estimateSize(obj) {
  return new Blob([JSON.stringify(obj)]).size;
}

const MAX_SAFE_SIZE = 900 * 1024; // 900 KB buffer

function splitIntoParts(entriesThisYear) {
  const parts = [];
  let current = {};

  for (const [entryId, entryData] of Object.entries(entriesThisYear)) {
    // Try adding to current part
    current[entryId] = entryData;

    if (estimateSize(current) > MAX_SAFE_SIZE) {
      // Remove the last added entry
      delete current[entryId];

      // Save the full part
      parts.push(current);

      // Start a new part with the entry that didn't fit
      current = { [entryId]: entryData };
    }
  }

  // Push the final part
  if (Object.keys(current).length > 0) {
    parts.push(current);
  }

  return parts;
}

// --- Ledger add entry ---
async function saveEntry() {
  flushAutoSave();
  const t = translations[currentLang];
  const editorEntry = [...historyStack].reverse().find(([name]) =>
    getStackPageElement(name) === document.getElementById("transaction-page"));
  const editorPage = editorEntry?.[0];
  const editorOptions = editorEntry?.[2];
  const editorId = editorEntry?.[4];

  let ws = null;
  if (editorPage?.includes("create")) {
    ws = workspace.create;
  } else if (editorPage === "transaction") {
    ws = workspace.transactions[editorOptions?.transactionId];
  }
  if (!ws) {
    showStatusMessage(currentLang === "zh" ? "账单页面已失效，请重新打开后保存。" : "The transaction is no longer available. Reopen it before saving.", "error");
    return;
  }

  const inputType = ws.inputType;
  const repoId = ws[inputType].repoId;

  const accountInfos = inputType === "transfer"
    ? [ws.transfer.fromAccountInfo, ws.transfer.toAccountInfo]
    : [ws[inputType].accountInfo];
  const resolvedAccounts = accountInfos.map(info => findAccountById(repoId, info?.account?.id));
  if (resolvedAccounts.some(info => !info)) {
    showStatusMessage(currentLang === "zh"
      ? "账户无法确定，请重新选择账户后保存。"
      : "The account could not be identified. Select an account before saving.", "error", 4000);
    return;
  }
  if (resolvedAccounts.some(info => (info.account["sub-accounts"] || []).length)) {
    showStatusMessage(currentLang === "zh"
      ? "有子账户的主账户不能用于记账，请选择子账户。"
      : "An account with sub-accounts cannot hold entries. Select a sub-account.", "error", 4000);
    return;
  }
  accountInfos.forEach((info, index) => Object.assign(info, resolvedAccounts[index]));

  if (inputType === "transfer") {
    const fromAcc = ws.transfer.fromAccountInfo.account.id;
    const toAcc = ws.transfer.toAccountInfo.account.id;

    // Prevent same-account transfers
    if (fromAcc === toAcc) {
      showStatusMessage(
        currentLang === "en"
          ? "The from and to accounts cannot be the same"
          : "转出账户和转入账户不能相同",
        "error",
        4000
      );
      return; // stop save
    }
  }

  let entryId = null;
  let writeMode = null;
  let loadedEntry_original = null;
  // -----------------------------
  // Generate entryId inline
  // -----------------------------
  if (editorPage.includes("create")) {
    entryId =
      ws.inputTransactionTime.replace(/[- :]/g, "") +
      Math.floor(Math.random() * 1_000_000)
        .toString()
        .padStart(6, "0");
    writeMode = "create";
  } else {
    entryId = ws.entryId;
    writeMode = "overwrite";
  }

  // remove empty item rows
  const cleanedItems = (ws.items ?? []).filter(item => {
    if (!item) return false;

    const name = item.name?.trim();
    const unitPrice = item.unitPrice?.toString().trim();
    const price = item.price?.toString().trim();

    // keep only rows with at least one non‑empty field
    return name || unitPrice || price;
  });

  // -----------------------------
  // Build entryData inline
  // -----------------------------
  const base = {
    entryId,
    type: inputType,
    amount: ws.amount ?? 0,
    repoId,
    transactionTime: ws.inputTransactionTime,
    items: cleanedItems,
    tags: ws.tags ?? [],
    notes: ws.notes ?? "",
    createdTimestamp: getFormattedTime(),
    lastModifiedTimestamp: getFormattedTime()
  };

  let entryData;

  if (inputType === "expense" || inputType === "income") {
    entryData = {
      ...base,
      primaryCategory: ws[inputType].primaryCategory,
      secondaryCategory: ws[inputType].secondaryCategory,
      account: ws[inputType].accountInfo.account.name,
      accountId: ws[inputType].accountInfo.account.id,
      currency: ws[inputType].accountInfo.account.currency,
      subject: ws[inputType].subject,
      collection: ws[inputType].collection,
      merchant: ws.merchant ?? "",
    };
  } else if (inputType === "transfer") {
    entryData = {
      ...base,
      toAmount: ws[inputType].sameCurrency ? (ws.amount ?? 0) : (ws[inputType].toAmount ?? 0),
      sameCurrency: ws[inputType].sameCurrency,
      fromAccount: ws[inputType].fromAccountInfo.account.name,
      fromAccountId: ws[inputType].fromAccountInfo.account.id,
      fromCurrency: ws[inputType].fromAccountInfo.account.currency,
      toAccount: ws[inputType].toAccountInfo.account.name,
      toAccountId: ws[inputType].toAccountInfo.account.id,
      toCurrency: ws[inputType].toAccountInfo.account.currency,
      merchant: ws.merchant ?? "",
    };
  } else if (inputType === "balance") {
    entryData = {
      ...base,
      account: ws[inputType].accountInfo.account.name,
      accountId: ws[inputType].accountInfo.account.id,
      currency: ws[inputType].accountInfo.account.currency
    };
  }

  try {
    // -----------------------------
    // Write entry to local SQLite DB (inline)
    // -----------------------------

    let localLedgerData = localLedgerDataMap[repoId] || {};
    if (localLedgerData[entryData.entryId]) {
      loadedEntry_original = localLedgerData[entryData.entryId]; // store a copy of the original entry
    }

    localLedgerData[entryData.entryId] = entryData; // overwrite with the new entry

    // Save back to map
    localLedgerDataMap[repoId] = localLedgerData;

    // -----------------------------
    // Append to local change log (inline)
    // -----------------------------
    localLogMap[repoId] ??= [];

    localLogMap[repoId].push({
      mode: writeMode,
      newEntry: entryData,
      entryId: entryData.entryId,
      timestamp: Date.now()
    });

    // Trim log if too long
    const MAX_LOG = 1000;
    if (localLogMap[repoId].length > MAX_LOG) {
      localLogMap[repoId] = localLogMap[repoId].slice(-MAX_LOG);
    }

    // -----------------------------
    // Persist local data + logs
    // -----------------------------
    await saveLocalJsonData("localLedgerDataMap.json", localLedgerDataMap);
    await saveLocalJsonData("localLogMap.json", localLogMap);

    // add or remove tags from tag map
    const oldTags = loadedEntry_original?.tags || [];
    const newTags = entryData.tags || [];

    const added = newTags.filter(t => !oldTags.includes(t));
    const removed = oldTags.filter(t => !newTags.includes(t));

    // Handle added tags
    for (const tag of added) {
      if (!settingsMap[repoId].tags[tag]) {
        settingsMap[repoId].tags[tag] = [];
      }

      if (!settingsMap[repoId].tags[tag].includes(entryId)) {
        settingsMap[repoId].tags[tag].push(entryId);
      }
    }

    // Handle removed tags
    for (const tag of removed) {
      if (!settingsMap[repoId].tags[tag]) continue;

      settingsMap[repoId].tags[tag] =
        settingsMap[repoId].tags[tag].filter(id => id !== entryId);

      if (settingsMap[repoId].tags[tag].length === 0) {
        delete settingsMap[repoId].tags[tag];
      }
    }

    const oldMerchant = loadedEntry_original?.merchant || "";
    const newMerchant = entryData.merchant || "";
    const merchantMap = settingsMap[repoId].merchants;
    if (oldMerchant && oldMerchant !== newMerchant && merchantMap &&
        Object.prototype.hasOwnProperty.call(merchantMap, oldMerchant)) {
      merchantMap[oldMerchant] = merchantMap[oldMerchant].filter(id => id !== entryId);
      if (!merchantMap[oldMerchant].length) delete merchantMap[oldMerchant];
    }
    if (newMerchant) {
      if (!settingsMap[repoId].merchants) settingsMap[repoId].merchants = {};
      if (!Object.prototype.hasOwnProperty.call(settingsMap[repoId].merchants, newMerchant)) {
        Object.defineProperty(settingsMap[repoId].merchants, newMerchant,
          { value: [], writable: true, enumerable: true, configurable: true });
      }
      if (!settingsMap[repoId].merchants[newMerchant].includes(entryId)) {
        settingsMap[repoId].merchants[newMerchant].push(entryId);
      }
    }

    if (!settingsMap[repoId].items) settingsMap[repoId].items = {};
    const itemMap = settingsMap[repoId].items;
    const oldItems = new Set((loadedEntry_original?.items || []).map(item => String(item?.name ?? "").trim()).filter(Boolean));
    const newItems = new Set((entryData.items || []).map(item => String(item?.name ?? "").trim()).filter(Boolean));
    for (const name of oldItems) {
      if (newItems.has(name) || !Object.prototype.hasOwnProperty.call(itemMap, name)) continue;
      itemMap[name] = itemMap[name].filter(id => id !== entryId);
      if (!itemMap[name].length) delete itemMap[name];
    }
    for (const name of newItems) {
      if (!Object.prototype.hasOwnProperty.call(itemMap, name)) {
        Object.defineProperty(itemMap, name, { value: [], writable: true, enumerable: true, configurable: true });
      }
      if (!itemMap[name].includes(entryId)) itemMap[name].push(entryId);
    }
    settingsMap[repoId].updatedAt = nextSyncTimestamp(settingsMap[repoId].updatedAt ?? 0);

    // Persist
    await saveLocalJsonData("ledger-settings.json", settingsMap);
    queueSyncChange({ repoId }, `${writeMode === "create" ? "新增" : "修改"}账目：${entryData.transactionTime} · ${entryData.amount}`, `${writeMode === "create" ? "Added" : "Edited"} entry: ${entryData.transactionTime} · ${entryData.amount}`);

    // -----------------------------
    // Cleanup workspace
    // -----------------------------
    if (editorPage.includes("create")) {
      delete workspace.create;
    } else {
      delete workspace.transactions[editorOptions.transactionId];
    }

    const editorIndex = historyStack.findIndex(entry => entry[4] === editorId);
    if (editorIndex !== -1) {
      removedPageHistoryIds.add(editorId);
      transactionRenderedHistoryId = null;
      if (editorIndex === historyStack.length - 1) {
        closeSelector();
        history.back();
      } else {
        historyStack.splice(editorIndex, 1);
        syncPageStackLayout();
      }
    }

  } catch (err) {
    console.error("Error saving transaction:", err);
    showStatusMessage(t.saveFailed, "error");
  }
}
window.saveEntry = saveEntry;

function diffEntries(original, updated) {
  // this function is used to find out the modifications made to an existing entry
  let changes = {};

  // Fields we want to ignore when comparing
  const ignore = new Set([
    "createdBy",
    "createdTimestamp",
    "lastModifiedBy",
    "lastModifiedTimestamp"
  ]);

  for (const key in updated) {
    if (ignore.has(key)) continue; // skip metadata fields

    if (updated[key] !== original[key]) {
      changes[key] = {
        before: original[key],
        after: updated[key]
      };
    }
  }

  changes.entryId = updated.entryId;
  changes.transactionTime = updated.transactionTime;
  changes.lastModifiedBy = updated.lastModifiedBy;
  changes.lastModifiedTimestamp = updated.lastModifiedTimestamp;

  return changes;

  // Example output
  // {
  //   entryId: string,
  //   transactionTime: datetime string,
  //   lastModifiedBy: userId,
  //   lastModifiedBy: timestamp,
  //
  //   amount: { before: 20, after: 30 },
  //   notes: { before: "", after: "Lunch" }
  // }

}

function convertUTC8ToLocal(dateStr) {
  // dateStr = "YYYY-MM-DD HH:mm:ss"
  const [datePart, timePart] = dateStr.split(" ");
  const [y, m, d] = datePart.split("-").map(Number);
  const [hh, mm, ss] = timePart.split(":").map(Number);

  // Create a Date object as if the input is UTC+8
  const utcDate = new Date(Date.UTC(y, m - 1, d, hh - 8, mm, ss));

  // Now convert to local time by formatting the Date object
  const localY = utcDate.getFullYear();
  const localM = String(utcDate.getMonth() + 1).padStart(2, "0");
  const localD = String(utcDate.getDate()).padStart(2, "0");
  const localH = String(utcDate.getHours()).padStart(2, "0");
  const localMin = String(utcDate.getMinutes()).padStart(2, "0");
  const localS = String(utcDate.getSeconds()).padStart(2, "0");

  return `${localY}-${localM}-${localD} ${localH}:${localMin}:${localS}`;
}

function triggerFilePicker(inputFieldId) {
  const repoId = document.getElementById("household-select").value;

  if (!repoId) {
    document.getElementById("household-select-feedback").textContent =
      currentLang === "en"
        ? "Please choose a household first."
        : "请先选择一个家庭账本。";
    return;
  } else {
    document.getElementById("household-select-feedback").textContent = "";
  }

  document.getElementById(inputFieldId).click();
}
window.triggerFilePicker = triggerFilePicker;

const dfd = window.dfd;

async function importFromSuiCSV(event) { // import CSV data from 随手记
  const file = event.target.files[0];
  if (!file) return;

  document.getElementById("sui-import-feedback").innerHTML = {
    en: "Reading selected file ... ",
    zh: "正在读取所选文件 ..."
  }[currentLang];

  // Read raw text from the file
  const text = await file.text();

  // Remove the first line (metadata)
  const cleanedText = text
    .split(/\r?\n/)
    .slice(1)
    .join("\n");

  // Convert cleaned text back into a Blob so Danfo treats it as a file
  const blob = new Blob([cleanedText], { type: "text/csv" });

  const df = await dfd.readCSV(blob);

  // Convert all null values to empty strings
  df.columns.forEach(col => {
    df[col] = df[col].apply(v => (v === null ? "" : v));
  });

  const repoId = document.getElementById("household-select").value;

  // entries is now a subcollection under households
  const entriesRef = collection(db, "households", repoId, "entries");

  // Build a map: columnName → index
  const colIndex = {};
  df.columns.forEach((name, idx) => colIndex[name] = idx);

  function val(row, colName) {
    return row[colIndex[colName]];
  }

  const missingRequired = [];          // rows with empty 类别 / 子类别 / 账户
  const otherEntries = [];             // array of entries with incompatible types
  const pendingTransfers = {};         // keyed by 关联Id
  const pendingBalance = [];           // array of balance entries

  let writePromises = [];

  let addDocCount = {
    "expense": 0,
    "income": 0,
    "transfer": 0,
    "balance": 0,
  };

  df.values.forEach((row, i) => {
    const type = val(row, "交易类型");
    const category = val(row, "类别");
    const subcategory = val(row, "子类别");
    const accountName = val(row, "账户");
    const currency = val(row, "账户币种");
    const linkId = val(row, "关联Id") || "";
    const amount = val(row, "金额");
    const date = val(row, "日期");
    const member = val(row, "成员");
    const project = val(row, "项目");
    const notes = val(row, "备注");

    const entryId =
      convertUTC8ToLocal(date).replace(/[- :]/g, "") +
      Math.floor(Math.random() * 1_000_000)
        .toString()
        .padStart(6, "0");

    // --- 1. 收入 / 支出: check required fields ---
    if (type === "收入" || type === "支出") {
      if (category === "" || subcategory === "" || accountName === "") {
        missingRequired.push({ index: i, row });
        return;
      }

      const transactionType = type === "收入" ? "income" : "expense";

      handleCategory(repoId, type, category, subcategory);
      const resolvedAccount = handleAccount(repoId, accountName, currency);

      const entryData = {
        entryId,
        type: transactionType,
        amount,
        repoId,
        primaryCategory: category,
        secondaryCategory: subcategory,
        account: resolvedAccount.name,
        currency,
        transactionTime: convertUTC8ToLocal(date),
        subject: member,
        collection: project,
        tags: [],
        notes,
        createdBy: currentUser.uid,
        createdTimestamp: getFormattedTime(),
        lastModifiedBy: currentUser.uid,
        lastModifiedTimestamp: getFormattedTime(),
      };

      const isThisYear = determineTransactionIsThisYear(entryData.transactionTime);
      if (isThisYear) {
        householdDocs[repoId].entriesThisYear ??= {};
        householdDocs[repoId].entriesThisYear[entryId] = entryData;
      }

      // Collect the promise — do NOT await here 
      writePromises.push(addDoc(entriesRef, entryData));
      addDocCount[transactionType] += 1;
      return;
    }

    // --- 2. 转出: store temporarily ---
    if (type === "转出") {
      const resolvedAccount = handleAccount(repoId, accountName, currency);
      pendingTransfers[linkId] = {
        out: { row, resolvedAccount }
      };
      return;
    }

    // --- 3. 转入: pair with 转出 ---
    if (type === "转入") {
      if (!pendingTransfers[linkId]) {
        pendingTransfers[linkId] = {};
      }
      const resolvedAccount = handleAccount(repoId, accountName, currency);
      pendingTransfers[linkId].in = { row, resolvedAccount };
      return;
    }

    // --- 4. 余额变更 ---
    if (type === "余额变更") {
      const resolvedAccount = handleAccount(repoId, accountName, currency);
      pendingBalance[linkId] = { row, resolvedAccount };
      return;
    }

    // --- 5. Other types: store for later output ---
    otherEntries.push({ rawRow: row });
  });

  Object.entries(pendingTransfers).forEach(([linkId, pair]) => {
    if (!pair.out || !pair.in) return;

    const outRow = pair.out.row;
    const inRow = pair.in.row;

    const entryData = {
      entryId,
      type: "transfer",
      amount: val(outRow, "金额"),
      toAmount: val(inRow, "金额"),
      sameCurrency: val(outRow, "账户币种") === val(inRow, "账户币种"),
      repoId,
      fromAccount: val(outRow, "账户"),
      fromCurrency: val(outRow, "账户币种"),
      toAccount: val(inRow, "账户"),
      toCurrency: val(inRow, "账户币种"),
      transactionTime: convertUTC8ToLocal(val(inRow, "日期")),
      tags: [],
      notes: val(inRow, "备注"),

      createdBy: currentUser.uid,
      createdTimestamp: getFormattedTime(),
      lastModifiedBy: currentUser.uid,
      lastModifiedTimestamp: getFormattedTime(),
    };

    const isThisYear = determineTransactionIsThisYear(entryData.transactionTime);
    if (isThisYear) {
      householdDocs[repoId].entriesThisYear ??= {};
      householdDocs[repoId].entriesThisYear[entryId] = entryData;
    }

    // Collect the promise — do NOT await here 
    writePromises.push(addDoc(entriesRef, entryData));
    addDocCount.transfer += 1;
  });

  Object.entries(pendingBalance).forEach((obj) => {
    const row = obj.row;

    const entryData = {
      entryId,
      type: "balance",
      amount: val(row, "金额"),
      repoId,
      account: val(row, "账户"),
      currency: val(row, "账户币种"),
      transactionTime: convertUTC8ToLocal(val(row, "日期")),
      tags: [],
      notes: val(row, "备注"),
      createdBy: currentUser.uid,
      createdTimestamp: getFormattedTime(),
      lastModifiedBy: currentUser.uid,
      lastModifiedTimestamp: getFormattedTime(),
    };

    const isThisYear = determineTransactionIsThisYear(entryData.transactionTime);
    if (isThisYear) {
      householdDocs[repoId].entriesThisYear ??= {};
      householdDocs[repoId].entriesThisYear[entryId] = entryData;
    }
    // Collect the promise — do NOT await here 
    writePromises.push(addDoc(entriesRef, entryData));
    addDocCount.balance += 1;
  });

  async function runInBatches(promises, batchSize = 20) {
    for (let i = 0; i < promises.length; i += batchSize) {
      const batch = promises.slice(i, i + batchSize);
      await Promise.all(batch);
    }
  }

  // write data to firebase in batches to avoid write‑stream exhaustion (massive writing at once)
  await runInBatches(writePromises, 20);


  let changes = {};
  changes.summary = { added: addDocCount };

  // Read the current log
  const log = householdDocs[repoId].entryChangeLog || [];

  // Append the new change
  log.push(changes);

  // If too long, trim the oldest entries
  const MAX_LOG = 1000;
  const trimmed = log.length > MAX_LOG
    ? log.slice(log.length - MAX_LOG)   // keep last 1000
    : log;

  const parts = splitIntoParts(householdDocs[repoId].entriesThisYear);

  const updatePayload = {
    "income-categories": householdDocs[repoId]["income-categories"],
    "expense-categories": householdDocs[repoId]["expense-categories"],
    accounts: householdDocs[repoId].accounts,
    entryChangeLog: trimmed,
    lastSynced: getFormattedTime()
  };

  // add parts for this year // these will go into entriesThisYear_part1, _part2, etc.
  parts.forEach((part, index) => {
    const key = `entriesThisYear_part${index + 1}`;
    updatePayload[key] = part;
  });

  // remove extra parts that are no longer needed
  for (let i = parts.length + 1; i <= 20; i++) {
    const key = `entriesThisYear_part${i}`;
    updatePayload[key] = deleteField();
  }

  const householdRef = doc(db, "households", repoId);

  await updateDoc(householdRef, updatePayload);

  console.log("saveEntry: total number of entriesThisYear parts:", parts.length)

  const div = document.getElementById("sui-import-feedback");

  if (missingRequired.length === 0) {
    div.textContent = {
      en: "No missing required fields detected.",
      zh: "未发现缺少必填字段的记录。"
    }[currentLang];
    return;
  }

  let html = `
    <div style="color:#b00020; font-weight:600; margin-bottom:8px;">
      ${{
      en: "Some entries were NOT imported because required fields are missing:",
      zh: "以下条目因缺少必填字段而未被导入："
    }[currentLang]}
    </div>
    <ul style="padding-left:18px; line-height:1.5;">`;

  missingRequired.forEach(item => {
    const row = item.row;

    html += `
      <li style="margin-bottom:6px;">
        <strong>#${item.index}</strong> — 
        ${{
        en: "Missing:",
        zh: "缺少："
      }[currentLang]}
        ${missingFieldsInRow(row).join(", ")}
        <br>
        <span style="font-size:calc(var(--font-size) * 0.681818); color:#555;">
          ${JSON.stringify(row)}
        </span>
      </li>
    `;
  });

  html += "</ul>";

  div.innerHTML = html;
}
window.importFromSuiCSV = importFromSuiCSV;

function handleCategory(repoId, type, primary, secondary) {
  const key = type === "收入" ? "income-categories" : "expense-categories";
  const list = householdDocs[repoId][key];

  let primaryObj = list.find(c => c.primary === primary);

  if (!primaryObj) {
    primaryObj = {
      primary,
      icon: "🏷️",
      secondaries: [{ name: secondary, icon: "🏷️" }]
    };
    list.push(primaryObj);
    return;
  }

  if (!primaryObj.secondaries.some(s => s.name === secondary)) {
    primaryObj.secondaries.push({ name: secondary, icon: "🏷️" });
  }
}

function handleAccount(repoId, name, currency) {
  const result = findSelectedAccount(repoId, null, name);

  // Not found → create new top-level account
  if (!result) {
    const newAcc = {
      name,
      icon: "💰",
      id: crypto.randomUUID(),
      currency,
      exclude: false,
      notes: "",
      "sub-accounts": []
    };
    householdDocs[repoId].accounts.cashAccounts[name] = newAcc;
    return newAcc;
  }

  const acc = result.account;

  // If currency mismatch OR has sub-accounts → create imported version
  if ((acc["sub-accounts"] && acc["sub-accounts"].length > 0) ||
    acc.currency !== currency) {

    const importedName = name + ({ en: " imported", zh: " 导入" }[currentLang]);

    const newAcc = {
      name: importedName,
      icon: "💰",
      id: crypto.randomUUID(),
      currency,
      exclude: false,
      notes: "",
      "sub-accounts": []
    };

    householdDocs[repoId].accounts[result.type][importedName] = newAcc;
    return newAcc;
  }

  return acc;
}

function populateHouseholdDropdown(userDoc, householdDocs) {
  const select = document.getElementById("household-select");

  // Clear everything except the placeholder
  select.innerHTML = `<option value="" disabled selected>${{
    en: "Choose a household to import data into",
    zh: "选择要导入数据的家庭账本"
  }[currentLang]}</option>`;

  userDoc.households.forEach(repoId => {
    const option = document.createElement("option");
    option.value = repoId;
    option.textContent = householdDocs[repoId].name;
    select.appendChild(option);
  });

  if (userDoc.households.length <= 1) {
    select.value = userDoc.households[0];
    document.getElementById("household-select-section").style.display = "none";
  } else {
    document.getElementById("household-select-section").style.display = "";
  }
}

function attachMobileGesture(el, {
  enableClick = false,
  allowNativeControls = false,
  dragMode = "none",
  dragDirection = "none", // direction must be specified for an "immediate" dragMode
  canDrag = null,
  longPressTime = 300,
  startOnMoveAfterLongPress = false,
  enableLongPressDelete = false,
  mouseDrag = false,
  passThroughClick = false,

  onClick,
  onDragStart,
  onDragMove,
  onDragEnd,
  onScrollEnd,
  onLongPressDelete,
  onRightClick
}) {
  let startX = 0;
  let startY = 0;

  let isDragging = false;
  let didLongPress = false;
  let didMove = false;

  let longPressTimer = null;
  let waitingForLongPressDrag = false;

  let tapHandled = false;

  el.addEventListener("touchstart", e => {
    waitingForLongPressDrag = false;
    if (allowNativeControls && e.target.closest("summary, select, input, textarea, label, [contenteditable], .account-entries-grouping")) return;
    if (dragMode === "longpress" && canDrag && !canDrag(e, el)) return;
    waitingForLongPressDrag = startOnMoveAfterLongPress;
    const t = e.touches[0];
    startX = t.clientX;
    startY = t.clientY;

    isDragging = false;
    didLongPress = false;
    didMove = false;

    if (dragMode === "longpress" || enableLongPressDelete) {
      longPressTimer = setTimeout(() => {
        didLongPress = true;

        if (enableLongPressDelete) {
          onLongPressDelete?.(e, el);
          e.preventDefault();
          e.stopPropagation();
          return;
        }

        if (dragMode === "longpress" && !startOnMoveAfterLongPress) {
          isDragging = true;
          onDragStart?.(e, el, startX, startY);
        }
      }, longPressTime);
    }
  });

  el.addEventListener("touchmove", e => {
    if (allowNativeControls && e.target.closest("summary, select, input, textarea, label, [contenteditable], .account-entries-grouping")) return;
    if (dragMode === "immediate" && el.classList.contains("card-sort-source")) return;
    const t = e.touches[0];
    const dx = Math.abs(t.clientX - startX);
    const dy = Math.abs(t.clientY - startY);

    // Cancel long press if item moves early
    if (dx > 10 || dy > 10) {
      didMove = true;
      clearTimeout(longPressTimer);
    }

    if (dragMode === "longpress" && waitingForLongPressDrag && didLongPress && didMove && !isDragging) {
      isDragging = true;
      onDragStart?.(e, el, startX, startY);
    }
    
    let allowDrag = false;

    if (dragDirection === "any") {
      allowDrag = true;
    } else if (dragDirection === "horizontal") {
      // Only start drag if horizontal movement dominates
      if (dx > dy) allowDrag = true;
    } else if (dragDirection === "vertical") {
      // Only start drag if vertical movement dominates
      if (dy > dx) allowDrag = true;
    }

    // Immediate drag (only if not scrolling)
    if (dragMode === "immediate" && !isDragging) {
      if (didMove && allowDrag && (!canDrag || canDrag(e, el))) {
        isDragging = true;
        onDragStart?.(e, el, startX, startY);
      } else {
        if (!el._scrolling) {
          el._scrolling = true;
          el._scrollStartY = startY; 

          const scrollEl = findScrollEl(el);
          el._startAtTop = scrollEl.scrollTop <= 0;
          el._startAtBottom = scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight;
        }
      }
    }

    if (isDragging) {
      onDragMove?.(e, el, startX, startY);
      e.preventDefault();
      e.stopPropagation();
    }
  }, { passive: false });

  el.addEventListener("touchend", e => {
    waitingForLongPressDrag = false;
    if (allowNativeControls && e.target.closest("summary, select, input, textarea, label, [contenteditable], .account-entries-grouping")) return;
    clearTimeout(longPressTimer);
    if (dragMode === "immediate" && el.classList.contains("card-sort-source")) {
      isDragging = false;
      el._scrolling = false;
      return;
    }
    
    if (el._scrolling) {
      el._scrolling = false;
      onScrollEnd?.(e, el);
      setTimeout(() => { didMove = false; didLongPress = false; }, 0);
      return;
    }
    
    if (didLongPress || isDragging || didMove) {
      if (isDragging) {
        isDragging = false;
        onDragEnd?.(e, el);
      }
      if (didLongPress) {
        e.preventDefault();
        e.stopPropagation();
      }
      setTimeout(() => { didMove = false; didLongPress = false; }, 0);
      return;
    }

    if (enableClick) {
      tapHandled = true; // mark tap as handled
      onClick?.(e, el);
      e.preventDefault();
      e.stopPropagation();
      setTimeout(() => { tapHandled = false; }, 0);
    }
  }, { passive: false });

  el.addEventListener("touchcancel", e => {
    clearTimeout(longPressTimer);
    waitingForLongPressDrag = false;
    if (isDragging && mouseDrag) onDragEnd?.(e, el);
    isDragging = false;
    didLongPress = false;
    didMove = false;
    el._scrolling = false;
  });

  if (mouseDrag) {
    let mouseDown = false;
    const move = e => {
      if (!mouseDown) return;
      if (!isDragging && Math.hypot(e.clientX - startX, e.clientY - startY) >= 8) {
        isDragging = true;
        didMove = true;
        onDragStart?.(e, el, startX, startY);
      }
      if (isDragging) {
        e.preventDefault();
        onDragMove?.(e, el, startX, startY);
      }
    };
    const end = e => {
      if (!mouseDown) return;
      mouseDown = false;
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", end);
      window.removeEventListener("blur", end);
      if (isDragging) {
        isDragging = false;
        onDragEnd?.(e, el);
        setTimeout(() => { didMove = false; }, 0);
      }
    };
    el.addEventListener("mousedown", e => {
      if (e.button !== 0 || (canDrag && !canDrag(e, el))) return;
      startX = e.clientX;
      startY = e.clientY;
      didMove = false;
      mouseDown = true;
      window.addEventListener("mousemove", move);
      window.addEventListener("mouseup", end);
      window.addEventListener("blur", end);
    });
    el.addEventListener("dragstart", e => e.preventDefault());
    el.addEventListener("click", e => {
      if (didMove) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, true);
  }

  el.addEventListener("click", e => {
    if (allowNativeControls && e.target.closest("summary, select, input, textarea, label, [contenteditable], .account-entries-grouping")) return;
    if (passThroughClick) return;
    e.preventDefault();
    e.stopPropagation();
    if (tapHandled) {
      tapHandled = false; // ignore synthetic click // already handled in touchend
      return;
    }

    if (didLongPress || isDragging || didMove) return;
    if (!enableClick) return;
    onClick?.(e, el);
  });

  el.addEventListener("contextmenu", e => {
    if (passThroughClick) return;
    if (allowNativeControls && !e.target.closest(".fe-entry-block")) return;
    e.preventDefault();
    e.stopPropagation();
    onRightClick?.(e, el);
  });
}

let cardSortBusy = false;
let cardSortActive = false;
function attachCardSorting(card, {
  list, selector, onDrop, onClick, canStart, allowInside = false,
  getUnit = item => [item], getPlacement = null, getHighlight = null,
  shrinkInside = true, previewInside = true, dragClass = null,
  longPressTime = 300, startOnMoveAfterLongPress = false
}) {
  let preview = null;
  let previewStyles = null;
  let placeholders = [];
  let sourceStyles = [];
  let target = null;
  let highlight = null;
  let position = null;
  let moved = false;
  let offsetX = 0;
  let offsetY = 0;
  let pointerX = 0;
  let pointerY = 0;
  let scrollFrame = 0;

  const clearTarget = () => {
    if (highlight) highlight.element.classList.remove(...highlight.classes);
    highlight = null;
    target = null;
  };
  const updateTarget = () => {
    const hit = document.elementFromPoint(pointerX, pointerY)?.closest(selector);
    if (placeholders.some(item => {
      const rect = item.getBoundingClientRect();
      return pointerX >= rect.left && pointerX <= rect.right && pointerY >= rect.top && pointerY <= rect.bottom;
    })) {
      if (position === "inside" && !previewInside) {
        clearTarget();
        preview.style.transform = "none";
      }
      return;
    }
    clearTarget();
    preview.style.transform = "none";
    if (!hit || hit === card || card.contains(hit) || !list.contains(hit)) return;
    target = hit;
    const rect = target.getBoundingClientRect();
    const x = (pointerX - rect.left) / rect.width;
    const y = (pointerY - rect.top) / rect.height;
    const canMoveInside = typeof allowInside === "function" ? allowInside(card, target) : allowInside;
    let horizontal = false;
    if (canMoveInside && x >= 0.2 && x <= 0.8 && y >= 0.25 && y <= 0.75) {
      position = "inside";
    } else {
      const grid = getComputedStyle(list).display === "grid";
      horizontal = grid && y >= 0.25 && y <= 0.75;
      position = horizontal
        ? (x < 0.5 ? "before" : "after")
        : (y < 0.5 ? "before" : "after");
    }
    const targetUnit = getUnit(target);
    const placement = getPlacement
      ? getPlacement(card, target, position)
      : { parent: targetUnit[0].parentNode, before: position === "before" ? targetUnit[0] : targetUnit[targetUnit.length - 1].nextSibling };
    if (!placement || sourceStyles.some(({ node }) => node.contains(placement.parent))) {
      clearTarget();
      return;
    }
    highlight = getHighlight ? getHighlight(card, target, position) : {
      element: target,
      classes: position === "inside" ? ["card-sort-inside"] : [
        "card-sort-target",
        horizontal ? (position === "before" ? "card-sort-left" : "card-sort-right") : `card-sort-${position}`
      ]
    };
    if (highlight) highlight.element.classList.add(...highlight.classes);
    if (position === "inside" && shrinkInside) {
      preview.style.transform = "scale(0.8)";
    }
    if (position !== "inside" || (getPlacement && previewInside)) {
      placeholders.forEach(item => placement.parent.insertBefore(item, placement.before));
    }
  };
  const autoScroll = () => {
    scrollFrame = 0;
    const scroll = list.closest(".scroll");
    if (!preview || !moved || !scroll) return;
    const rect = scroll.getBoundingClientRect();
    const direction = pointerY < rect.top + 40 ? -1 : pointerY > rect.bottom - 40 ? 1 : 0;
    if (!direction) return;
    const previous = scroll.scrollTop;
    scroll.scrollTop += direction * 12;
    if (scroll.scrollTop !== previous) {
      updateTarget();
      scrollFrame = requestAnimationFrame(autoScroll);
    }
  };
  attachMobileGesture(card, {
    dragMode: "longpress",
    longPressTime,
    startOnMoveAfterLongPress,
    mouseDrag: true,
    enableClick: !!onClick,
    passThroughClick: !onClick,
    canDrag: e => !cardSortBusy && !cardSortActive && (!canStart || canStart(e)),
    onClick,
    onDragStart: (e, el, x, y) => {
      if (cardSortActive || cardSortBusy) return;
      cardSortActive = true;
      moved = false;
      const rect = card.getBoundingClientRect();
      offsetX = x - rect.left;
      offsetY = y - rect.top;
      preview = card.cloneNode(true);
      preview.removeAttribute("id");
      preview.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
      previewStyles = document.createElement("style");
      const originals = [card, ...card.querySelectorAll("*")];
      const copies = [preview, ...preview.querySelectorAll("*")];
      const pseudoRules = [];
      originals.forEach((original, index) => {
        const copy = copies[index];
        const style = getComputedStyle(original);
        for (const property of style) copy.style.setProperty(property, style.getPropertyValue(property));
        for (const pseudo of ["::before", "::after"]) {
          const pseudoStyle = getComputedStyle(original, pseudo);
          if (pseudoStyle.content === "none" || pseudoStyle.content === "normal") continue;
          copy.dataset.cardSortPseudo = index;
          const declarations = [...pseudoStyle].map(property => `${property}:${pseudoStyle.getPropertyValue(property)};`).join("");
          pseudoRules.push(`[data-card-sort-pseudo="${index}"]${pseudo}{${declarations}}`);
        }
      });
      previewStyles.textContent = pseudoRules.join("\n");
      document.head.appendChild(previewStyles);
      preview.classList.add("card-sort-preview");
      preview.style.setProperty("width", `${rect.width}px`, "important");
      preview.style.setProperty("height", `${rect.height}px`, "important");
      preview.style.left = `${rect.left}px`;
      preview.style.top = `${rect.top}px`;
      preview.setAttribute("aria-hidden", "true");
      preview.inert = true;
      document.body.appendChild(preview);
      if (dragClass) list.classList.add(dragClass);
      sourceStyles = getUnit(card).map(node => ({ node, style: node.getAttribute("style") }));
      placeholders = sourceStyles.map(({ node }) => {
        const placeholder = node.cloneNode(true);
        placeholder.removeAttribute("id");
        placeholder.querySelectorAll("[id]").forEach(child => child.removeAttribute("id"));
        placeholder.classList.add("card-sort-placeholder");
        placeholder.style.setProperty("pointer-events", "none", "important");
        placeholder.setAttribute("aria-hidden", "true");
        placeholder.inert = true;
        node.parentNode.insertBefore(placeholder, node);
        node.style.setProperty("position", "absolute", "important");
        node.style.setProperty("opacity", "0", "important");
        node.style.setProperty("pointer-events", "none", "important");
        return placeholder;
      });
      document.body.classList.add("card-sorting");
      card.classList.add("card-sort-source");
      card._scrolling = false;
    },
    onDragMove: e => {
      if (!preview) return;
      const point = e.touches ? e.touches[0] : e;
      moved = true;
      pointerX = point.clientX;
      pointerY = point.clientY;
      preview.style.left = `${pointerX - offsetX}px`;
      preview.style.top = `${pointerY - offsetY}px`;
      updateTarget();
      if (!scrollFrame) scrollFrame = requestAnimationFrame(autoScroll);
    },
    onDragEnd: async e => {
      if (!preview) return;
      if (scrollFrame) cancelAnimationFrame(scrollFrame);
      scrollFrame = 0;
      preview?.remove();
      preview = null;
      previewStyles?.remove();
      previewStyles = null;
      placeholders.forEach(item => item.remove());
      placeholders = [];
      sourceStyles.forEach(({ node, style }) => {
        if (style === null) node.removeAttribute("style");
        else node.setAttribute("style", style);
      });
      sourceStyles = [];
      if (dragClass) list.classList.remove(dragClass);
      cardSortActive = false;
      document.body.classList.remove("card-sorting");
      card.classList.remove("card-sort-source");
      const destination = target;
      const dropPosition = position;
      clearTarget();
      if (!moved || !destination || e.type === "touchcancel" || e.type === "blur") return;
      cardSortBusy = true;
      try {
        await onDrop(destination, dropPosition);
      } catch (error) {
        console.error("Failed to sort cards", error);
        showStatusMessage(error.message || (currentLang === "zh" ? "排序失败，请检查同步状态。" : "Sorting failed. Check sync status."), "error", 8000);
      } finally {
        cardSortBusy = false;
      }
    }
  });
}

function attachEntryGestures(page, onDelete, onScrollEnd) {
  if (page._entryGesturesAttached) return;
  page._entryGesturesAttached = true;
  attachMobileGesture(page, {
    enableClick: true,
    allowNativeControls: true,
    dragMode: "immediate",
    dragDirection: "horizontal",
    canDrag: e => !!e.target.closest(".fe-entry-block"),
    onClick: async e => {
      if (e.target.id === "go-create-btn") {
        showPage("create", "navTransaction");
        return;
      }
      const block = e.target.closest(".fe-entry-block");
      if (!block) return;
      const { entryId, repoId } = block.dataset;
      if (!localLedgerDataMap[repoId]?.[entryId]) return;

      if (e.target.closest(".duplicate-btn")) {
        let proceed = true;
        if (workspace.create) {
          proceed = await new Promise(resolve => {
            showPopupWindow({
              title: currentLang === "en" ? "Confirm Duplicate" : "确认复制",
              message: currentLang === "en"
                ? "You already have an entry in progress. Creating a duplicate will clear the existing information. Do you want to proceed with creating the duplicate?"
                : "您已有正在创建的条目。复制新条目将清除原有内容，确定继续？",
              buttons: [
                { text: currentLang === "en" ? "Duplicate" : "复制", onClick: () => resolve(true) },
                { text: currentLang === "en" ? "Cancel" : "取消", primary: true, onClick: () => resolve(false) }
              ],
              onOutsideClick: () => {}
            });
          });
        }
        if (proceed) showPage("create", translations[currentLang].navTransaction, {
          mode: "duplicateExistingEntry", repoId, transactionId: entryId
        });
        return;
      }
      if (e.target.closest(".delete-btn")) {
        const button = e.target.closest(".delete-btn");
        if (button.disabled) return;
        button.disabled = true;
        try {
          await deleteEntry(repoId, entryId);
          await onDelete();
        } catch (error) {
          console.error("Failed to delete transaction", error);
          alert(currentLang === "zh" ? "删除交易失败，请检查数据和网络。" : "Failed to delete the transaction. Check your data and connection.");
          button.disabled = false;
          if (!localLedgerDataMap[repoId]?.[entryId]) await onDelete();
        }
        return;
      }
      if (e.target.closest(".edit-btn") || !block.classList.contains("show-actions")) {
        showPage("transaction", translations[currentLang].edit, {
          mode: "loadExistingEntry", repoId, transactionId: entryId
        });
      } else {
        block.classList.remove("show-actions");
      }
    },
    onDragStart: (e, el, startX) => {
      const block = e.target.closest(".fe-entry-block");
      if (!block) return;
      el._scrolling = false;
      block._startX = startX;
    },
    onDragEnd: e => {
      const block = e.target.closest(".fe-entry-block");
      if (!block || block._startX == null) return;
      const diff = block._startX - e.changedTouches[0].clientX;
      delete block._startX;
      if (diff > 40) block.classList.add("show-actions");
      else if (diff < -40) block.classList.remove("show-actions");
    },
    onScrollEnd,
    onRightClick: e => {
      const block = e.target.closest(".fe-entry-block");
      if (block) block.classList.add("show-actions");
    }
  });
}

function pinEntry(subWorkspace) {
  const { name, title, options } = window.currentPageMeta;

  const exists = pinnedEntries.some(p =>
    p.name === name &&
    p.options.transactionId === options.transactionId
  );
  if (exists) {
    onReturnButton();   // refresh UI
    return;
  };

  const opts = {
    ...options,
    mode: "loadFromWorkspace",
    subWorkspace,
    bubbleType: subWorkspace.inputType,
    bubbleColor: randomBubbleColor(subWorkspace.inputType),   // store color
    bubbleLeft: (window.innerWidth - 58) + "px",
    bubbleTop: (window.innerHeight * 0.25 + pinnedEntries.length * 70) + "px"
  };

  pinnedEntries.push({ name, title, options: opts });
  onReturnButton();
}
window.pinEntry = pinEntry;

function renderPinnedBubbles() {
  const container = document.getElementById("pinned-bubbles-container");
  container.innerHTML = "";

  pinnedEntries.forEach((entry, index) => {
    const bubble = document.createElement("div");
    bubble.className = "pinned-bubble";
    bubble.dataset.index = index;

    bubble.textContent = entry.options.subWorkspace.amount ?? "?";

    // If inputType changed, regenerate bubbleColor
    const currentType = entry.options.subWorkspace.inputType;
    const storedColor = entry.options.bubbleColor;
    const storedType = entry.options.bubbleType;

    if (storedType !== currentType) {
      const newColor = randomBubbleColor(currentType);
      entry.options.bubbleColor = newColor;
      entry.options.bubbleType = currentType;
    }

    // Use stored or updated color
    bubble.style.background = entry.options.bubbleColor;

    // Use stored position if available
    if (entry.options.bubbleLeft !== null) {
      bubble.style.left = entry.options.bubbleLeft;
      bubble.style.top = entry.options.bubbleTop;
      bubble.style.position = "fixed";
    }

    container.appendChild(bubble);
  });

  initPinnedBubbleInteractions();
}

function randomBubbleColor(inputType) {
  // random blend from 0% to 60%
  const blend = Math.floor(Math.random() * 61);

  if (inputType === "income") {
    return `color-mix(in srgb,
      var(--income-color) ${100 - blend}%,
      var(--bg) ${blend}%
    )`;
  }

  if (inputType === "expense") {
    return `color-mix(in srgb,
      var(--expense-color) ${100 - blend}%,
      var(--bg) ${blend}%
    )`;
  }

  return `color-mix(in srgb,
    var(--primary) ${100 - blend}%,
    var(--bg) ${blend}%
  )`;
}

function initPinnedBubbleInteractions() {
  const bubbles = document.querySelectorAll("#pinned-bubbles-container .pinned-bubble");

  bubbles.forEach(bubble => {
    let offsetX = 0;
    let offsetY = 0;

    attachMobileGesture(bubble, {
      enableClick: true,
      dragMode: "immediate",
      dragDirection: 'any',
      enableLongPressDelete: true,
      longPressTime: 500,

      onClick: async () => {
        const index = Number(bubble.dataset.index);
        const entry = pinnedEntries[index];

        const [prevPage] = historyStack[historyStack.length - 1];
        if (prevPage.includes("transaction") || prevPage.includes("create")) {
          await onReturnButton();
        }

        setTimeout(() => showPage(entry.name, entry.title, entry.options), 300);
      },

      onDragStart: (e, el, startX, startY) => {
        const rect = el.getBoundingClientRect();
        offsetX = rect.left;
        offsetY = rect.top;
        el.classList.add("dragging");
      },

      onDragMove: (e, el, startX, startY) => {
        const t = e.touches[0];
        el.style.left = offsetX + (t.clientX - startX) + "px";
        el.style.top = offsetY + (t.clientY - startY) + "px";
        el.style.position = "fixed";
      },

      onDragEnd: (e, el) => {
        el.classList.remove("dragging");

        const rect = el.getBoundingClientRect();
        const mid = window.innerWidth / 2;

        const left = rect.left < mid ? "10px" : (window.innerWidth - 58) + "px";
        const top = rect.top + "px";

        el.style.left = left;
        el.style.top = top;

        const index = Number(el.dataset.index);
        const entry = pinnedEntries[index];
        entry.options.bubbleLeft = left;
        entry.options.bubbleTop = top;
      },

      onLongPressDelete: (e, el) => {
        const index = Number(el.dataset.index);
        pinnedEntries.splice(index, 1);
        renderPinnedBubbles();
      },

      onRightClick: (e, el) => {
        const index = Number(el.dataset.index);
        pinnedEntries.splice(index, 1);
        renderPinnedBubbles();
      }
    });
  });
}

async function toggleBookmark() {
  const { name, title, options } = window.currentPageMeta;

  let personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
  if (!personalSettings) personalSettings = {};

  if (!personalSettings.favourites) personalSettings.favourites = [];

  // Check if already favourited
  const exists = personalSettings.favourites.find(f =>
    f.name === name &&
    JSON.stringify(f.options) === JSON.stringify(options)
  );

  if (exists) {
    // Remove favourite
    personalSettings.favourites =
      personalSettings.favourites.filter(f => f !== exists);

  } else {
    // Add favourite
    personalSettings.favourites.push({ name, title, options });
  }

  personalSettings.updatedAt = nextSyncTimestamp(personalSettings.updatedAt ?? 0);

  await saveLocalJsonData("ledger-personal-settings.json", personalSettings);
  queueSyncChange({ syncPersonalSettings: true }, `${exists ? "取消收藏" : "收藏"}页面：${title}`, `${exists ? "Removed favourite" : "Favourited page"}: ${title}`);

  updateBookmarkIcon();
}
window.toggleBookmark = toggleBookmark;

async function updateBookmarkIcon() {
  const btn = document.getElementById("bookmark-btn-headerbar");
  const { name, title, options } = window.currentPageMeta;

  const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
  const favs = personalSettings?.favourites || [];

  const exists = favs.find(f =>
    f.name === name &&
    JSON.stringify(f.options) === JSON.stringify(options)
  );

  btn.setAttribute("aria-pressed", String(Boolean(exists)));
  btn.setAttribute("aria-label", exists ? translations[currentLang].removeBookmarkAction : translations[currentLang].bookmarkAction);
}

async function renderHomeFavourites() {
  const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
  const favs = personalSettings?.favourites || [];

  const row = document.getElementById("home-bookmarks");
  row.innerHTML = "";

  favs.forEach((fav, index) => {
    const item = document.createElement("div");
    item.className = "home-fav-item";
    item.textContent = fav.title;
    item.dataset.index = index;
    item.dataset.sortKey = JSON.stringify(fav);

    row.appendChild(item);
  });

  document.getElementById("home-bookmarks-section").style.display =
    favs.length > 0 ? "block" : "none";

  initFavouriteInteractions();
}

function initFavouriteInteractions() {
  const list = document.getElementById("home-bookmarks");
  list.querySelectorAll(".home-fav-item").forEach(item => {
    attachCardSorting(item, {
      list,
      selector: ".home-fav-item",
      getHighlight: () => null,
      onClick: () => openFavouriteByIndex(Number(item.dataset.index)),
      onDrop: (target, position) => reorderFavouriteItems(item, target, position)
    });
  });
}

async function reorderFavouriteItems(a, b, position) {
  const i = Number(a.dataset.index);
  const j = Number(b.dataset.index);

  const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
  const favs = personalSettings?.favourites;
  if (!favs || JSON.stringify(favs[i]) !== a.dataset.sortKey || JSON.stringify(favs[j]) !== b.dataset.sortKey) {
    throw new Error(currentLang === "zh" ? "收藏已更改，请刷新后重试。" : "Favourites have changed. Refresh and try again.");
  }
  const [moved] = favs.splice(i, 1);
  const targetIndex = j - (i < j ? 1 : 0);
  favs.splice(targetIndex + (position === "after" ? 1 : 0), 0, moved);
  const expected = JSON.stringify(favs);
  personalSettings.updatedAt = Math.max(Date.now(), (personalSettings.updatedAt || 0) + 1);
  await saveLocalJsonData("ledger-personal-settings.json", personalSettings);
  queueSyncChange({ syncPersonalSettings: true }, `调整收藏顺序：${favs[targetIndex + (position === "after" ? 1 : 0)]?.title || ""}`, `Reordered favourite: ${favs[targetIndex + (position === "after" ? 1 : 0)]?.title || ""}`);
  const synced = await loadLocalJsonData("ledger-personal-settings.json", null);
  if (JSON.stringify(synced?.favourites) !== expected) {
    throw new Error(currentLang === "zh" ? "同步覆盖了收藏顺序，请检查同步状态。" : "Sync overwrote the favourites order. Check sync status.");
  }
  await renderHomeFavourites();
}

async function openFavouriteByIndex(i) {
  const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
  const fav = personalSettings.favourites[i];

  showPage(fav.name, fav.title, fav.options);
}

navigator.geolocation.getCurrentPosition(async (pos) => {
  const lat = pos.coords.latitude;
  const lon = pos.coords.longitude;
  loadLocalWeather(lat, lon);
}, (err) => {
  console.log("Location denied");
  console.log(err);
});

async function loadLocalWeather(lat, lon) {
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `&current=temperature_2m,weather_code,is_day&timezone=auto`;

    const res = await fetch(url);

    if (res.ok) {
      const data = await res.json();

      const temp = data.current.temperature_2m;
      const code = data.current.weather_code;
      const isDay = data.current.is_day;

      updateWeatherUI(temp, code, isDay, lat, lon);
    }
  } catch (err) {
    console.log("Weather fetch failed:", err);
  }
}

function updateWeatherUI(temp, code, isDay, lat, lon) {
  const emoji = getWeatherEmoji(code, isDay);

  const btn = document.getElementById("home-weather-btn");
  btn.innerHTML = `${emoji} ${temp.toFixed(1)}°C`;
  btn.style.color = getTempColor(temp);
  btn.onclick = () => openWeatherSite(lat, lon);
}

function getWeatherEmoji(code, isDay) {
  if (code === 0) return isDay ? "☀️" : "🌙";   // clear
  if (code === 1 || code === 2) return isDay ? "⛅" : "☁️";
  if (code === 3) return "☁️";        // 阴天

  if (code === 45 || code === 48) return "🌫️"; // fog
  if (code >= 51 && code <= 67) return "🌧️"; // 小雨
  if (code >= 71 && code <= 77) return "🌨️"; // 小雪
  if (code >= 80 && code <= 82) return "🌦️"; // 阵雨
  if (code === 85 || code === 86) return "🌨️";
  if (code >= 95) return "⛈️";        // 雷暴

  showStatusMessage(`Weather code ${code} unknown`);
  return "❓";                         // 未知天气
}

function getTempColor(temp) {
  if (temp <= -10) return "#0040FF";   // strong deep blue
  if (temp <= 0) return "#2A7FFF";    // medium saturated blue
  if (temp <= 10) return "#4FB3FF";    // bright sky-blue
  if (temp <= 20) return "#00CC66";    // green
  if (temp <= 25) return "#FFCC00";    // yellow
  if (temp <= 30) return "#FF8800";    // orange
  if (temp <= 35) return "#FF0000";    // red
  return "#CC0000";                    // dark red
}

function openWeatherSite(lat, lon) {
  window.open(`https://weather.gc.ca/en/location/index.html?coords=${lat},${lon}`, "_blank");
}
window.openWeatherSite = openWeatherSite;

// history stacks
let historyStack = [["home", "homeTitle", "Xiaoxin's Ledger App"]];
const removedPageHistoryIds = new Set();
let transactionRenderedHistoryId = null;
let pageStackReturning = false;
let pageStackDeparting = null;
let openSelector = null;
let keypadOpen = false;

function getRenderedTransactionWorkspace() {
  const entry = historyStack.find(item => item[4] === transactionRenderedHistoryId);
  const subWorkspace = entry?.[0] === "create"
    ? workspace.create
    : entry?.[0] === "transaction"
      ? workspace.transactions[entry[2]?.transactionId]
      : null;
  if (!subWorkspace) throw new Error("The displayed transaction workspace is unavailable.");
  return subWorkspace;
}

async function handleTransactionSecondaryAction() {
  const editor = historyStack.find(item => item[4] === transactionRenderedHistoryId);
  if (!editor || !["create", "transaction"].includes(editor[0])) {
    showStatusMessage(currentLang === "zh" ? "账单页面已失效，请重新打开。" : "The transaction is no longer available. Reopen it.", "error");
    return;
  }

  const button = document.getElementById("second-btn-nav");
  if (button.disabled) return;
  button.disabled = true;
  const saveButtons = ["save-btn-nav", "save-btn-headerbar"].map(id => document.getElementById(id));
  const saveButtonStates = saveButtons.map(item => item.disabled);
  saveButtons.forEach(item => { item.disabled = true; });
  try {
    flushAutoSave();
    if (editor[0] === "create") {
      delete workspace.create;
      await showPage("create", editor[1], {});
      return;
    }

    const { repoId, transactionId } = editor[2] || {};
    if (!localLedgerDataMap[repoId]?.[transactionId]) {
      showStatusMessage(currentLang === "zh" ? "原账目已不存在。" : "The original entry no longer exists.", "error");
      return;
    }
    await deleteEntry(repoId, transactionId);
    flushAutoSave();
    delete workspace.transactions[transactionId];
    const editorIndex = historyStack.findIndex(item => item[4] === editor[4]);
    if (editorIndex !== -1) {
      removedPageHistoryIds.add(editor[4]);
      if (transactionRenderedHistoryId === editor[4]) transactionRenderedHistoryId = null;
      if (editorIndex === historyStack.length - 1) {
        closeSelector();
        history.back();
      } else {
        historyStack.splice(editorIndex, 1);
        syncPageStackLayout();
      }
    }
  } catch (error) {
    console.error("Failed to process transaction action:", error);
    showStatusMessage(currentLang === "zh" ? "操作失败，请检查账本数据和存储。" : "Action failed. Check ledger data and storage.", "error", 8000);
  } finally {
    button.disabled = false;
    saveButtons.forEach((item, index) => { item.disabled = saveButtonStates[index]; });
  }
}

const accountTitleHeader = document.querySelector(".header-bar");
const accountTitle = document.getElementById("app-title");
const accountTitleReturn = document.getElementById("return-btn");
const accountTitleActions = document.querySelector(".header-right-group");

function fitAccountTitle() {
  if (!accountTitleHeader.classList.contains("account-title-header")) return;

  const headerRect = accountTitleHeader.getBoundingClientRect();
  const returnRect = accountTitleReturn.getBoundingClientRect();
  const actionsRect = accountTitleActions.getBoundingClientRect();
  const gap = 8;
  const left = Math.max(0, returnRect.right - headerRect.left + gap);
  const right = Math.max(0, headerRect.right - actionsRect.left + gap);
  accountTitle.style.left = `${left}px`;
  accountTitle.style.right = `${right}px`;
  accountTitle.style.fontSize = "";

  const normalSize = parseFloat(getComputedStyle(accountTitle).fontSize);
  if (accountTitle.scrollWidth <= accountTitle.clientWidth) return;

  let minSize = normalSize * 0.7;
  let maxSize = normalSize;
  for (let i = 0; i < 10; i++) {
    const size = (minSize + maxSize) / 2;
    accountTitle.style.fontSize = `${size}px`;
    if (accountTitle.scrollWidth <= accountTitle.clientWidth) {
      minSize = size;
    } else {
      maxSize = size;
    }
  }
  accountTitle.style.fontSize = `${minSize}px`;
}

function enableAccountTitleFit() {
  accountTitleHeader.classList.add("account-title-header");
  accountTitle.title = accountTitle.textContent;
  fitAccountTitle();
}

const accountTitleResizeObserver = new ResizeObserver(fitAccountTitle);
accountTitleResizeObserver.observe(accountTitleHeader);
accountTitleResizeObserver.observe(accountTitleReturn);
accountTitleResizeObserver.observe(accountTitleActions);
window.addEventListener("resize", fitAccountTitle);
document.fonts.ready.then(fitAccountTitle);

async function showPage(name, title = latestTitle, options = {}) {
  flushAutoSave();
  const t = translations[currentLang];

  const listPage = document.getElementById("filtered-entries-page");
  if (name === "filtered-entries" &&
      document.getElementById("pages-wrapper").classList.contains("page-stack-layout") &&
      listPage.classList.contains("stack-visible") &&
      historyStack[historyStack.length - 1][0] !== name) {
    const listIndex = findFilteredEntriesHistoryIndex();
    if (listIndex !== -1) {
      historyStack[listIndex] = [name, title, options, historyStack[listIndex][3], historyStack[listIndex][4]];
      await renderFilteredEntriesPage(options);
      return;
    }
  }

  if (name === "create" || name === "transaction") {
    const repoId = options.repoId || (name === "transaction"
      ? workspace.transactions[options.transactionId]?.[workspace.transactions[options.transactionId]?.inputType]?.repoId
      : workspace.create?.[workspace.create?.inputType]?.repoId) || selectedRepos?.ledgerRepos[0]?.id;
    const accounts = settingsMap?.[repoId]?.accounts;
    if (accounts && !accountTypes.some(type => (accounts[type] || []).length)) {
      alert(currentLang === "zh" ? "请先在账户管理中新增账户，再记账。" : "Add an account in account management before recording transactions.");
      return;
    }
  }

  accountTitleHeader.classList.remove("account-title-header");
  accountTitle.style.removeProperty("left");
  accountTitle.style.removeProperty("right");
  accountTitle.style.removeProperty("font-size");
  accountTitle.removeAttribute("title");

  // hide all pages
  document.getElementById("return-btn").style.display = "none";
  document.getElementById("return-btn").textContent = t.back;
  document.getElementById("home-weather-btn").style.display = "none";
  document.getElementById("bookmark-btn-headerbar").style.display = "none";
  document.getElementById("pin-btn-headerbar").style.display = "none";
  document.getElementById("save-btn-headerbar").style.display = "none";
  document.getElementById("search-btn-headerbar").style.display = "none";
  document.getElementById("manage-btn-headerbar").style.display = "none";
  document.getElementById("accounts-settings-btn").style.display = "none";
  document.getElementById("accounts-settings-menu").hidden = true;
  document.getElementById("accounts-settings-btn").setAttribute("aria-expanded", "false");
  document.getElementById("delete-btn-headerbar").style.display = "none";
  document.getElementById("add-btn-headerbar").style.display = "none";
  document.getElementById("transaction-nav").style.display = "none";

  let target = null;
  let latest = null;
  let pageWasAdded = false;

  vibrate(30); // milliseconds

  window.currentPageMeta = { name, title, options };

  latest = historyStack[historyStack.length - 1]; // there should always be at least one historyStack
  [latestPage, latestTitle, latestOptions] = latest; // retreive the latest page

  if (name !== latestPage) {
    // if the target page is not latest page, display this page
    latestPage = name;
    latestTitle = title;
    latestOptions = options;
    pageWasAdded = true;

    // push a new history entry for this new page
    const pageHistoryId = crypto.randomUUID();
    history.pushState({ page: latestPage, pageHistoryId }, "", location.href);
    historyStack.push([latestPage, latestTitle, options, undefined, pageHistoryId]);
  } else if (name === "filtered-entries" || name === "transaction" || name === "create") {
    const sameTransaction = name !== "transaction" ||
      latestOptions?.transactionId === options.transactionId;
    const focused = sameTransaction && historyStack[historyStack.length - 1][3];
    latestTitle = title;
    latestOptions = options;
    historyStack[historyStack.length - 1] = [name, title, options, focused, latest[4]];
  }

  if (latestPage.includes("create")) { // when creating an entry
    target = document.getElementById("transaction-page");
  } else {
    target = document.getElementById(latestPage + "-page");
  }
  if (!target) return;

  const current = getComputedStyle(target).transform;

  // If it's not already at translateX(0), move it there
  if ((current === "none" || current.includes("matrix") && !current.includes("1, 0, 0, 1, 0, 0"))) {
    target.style.transform = "translateX(0%)";
    if (name !== "home" && target.id !== "transaction-page") {
      // Do not enable swipe on transaction page, because swiping left and right on a transaction page switches between transaction types
      enablePageSwipe(target);
    }
  }

  if (historyStack.length > 1) { // if not at base
    document.getElementById("return-btn").style.display = "block";
    document.getElementById("home-nav").style.display = "none";

    if (latestPage !== "settings") {
      document.getElementById("bookmark-btn-headerbar").style.display = "block";
      updateBookmarkIcon();
    }

  } else { // at home page
    document.getElementById("home-weather-btn").style.display = "block";
    document.getElementById("search-btn-headerbar").style.display = "block";
    document.getElementById("home-nav").style.display = "flex";
    renderHomeFavourites();

    console.log(settingsMap)
    renderAlertCenter();

    updateKanbanRow("presetToday", 0, getDateRange('today')); // to distinguish from any "Today" kanban that user defines
    updateKanbanRow({ en: "This Month", zh: "本月" }[currentLang], 1, getDateRange('thisMonth'));
    updateKanbanRow({ en: "This Year", zh: "本年" }[currentLang], 2, getDateRange('thisYear'));
    updateKanbanRow("presetUpcoming", 3, getDateRange('upcoming'));

    displayHomeImage();
  };

  document.getElementById("app-title").textContent = t[latestTitle] ?? latestTitle;

  let dateTimeBtn = null;

  // show the page
  target.style.display = ["account-detail", "filtered-entries"].includes(latestPage) ? "flex" : "block";
  target.style.zIndex = historyStack.length;
  if (target.id === "transaction-page") {
    transactionRenderedHistoryId = historyStack[historyStack.length - 1][4];
  }
  syncPageStackLayout(target, pageWasAdded && !pageStackReturning);
  pageStackReturning = false;
  
  // Page special handling
  if (latestPage.includes("transaction") || latestPage.includes("create")) {

    let subWorkspace = null;
    let activeForm;

    if (latestPage.includes("create")) { // when creating an entry
      document.getElementById("return-btn").textContent = t.cancel;

      let inProgress = !!workspace.create;

      if (!inProgress) { // reset button texts when creating a new entry
        if (!options.mode || options.mode !== "duplicateExistingEntry") {
          workspace.create = {};

          workspace.create.inputTypeIndex = 0;
          workspace.create.inputType = transactionTypes[0]; // start with expense
          workspace.create.amount = 0;
          workspace.create.calculation = "";
          workspace.create.tags = [];
          workspace.create.merchant = "";
          workspace.create.notes = "";
        } else { // duplicate an existing entry
          loadEntryIntoWorkspace(options.repoId, options.transactionId); // first load this entry

          const original = workspace.transactions[options.transactionId]; // then copy this entry
          console.log(original)
          workspace.create = JSON.parse(JSON.stringify(original)); // deep copy
        }

        activeForm = workspace.create.inputType + "-form";
        dateTimeBtn = document.querySelector(`#${activeForm} .selector-button[data-type='datetime']`);
        let householdBtn = document.querySelector(`#${activeForm} .selector-button[data-type='household']`);
        let categoryBtn = document.querySelector(`#${activeForm} .selector-button[data-type='category']`);
        let accountBtn = document.querySelector(`#${activeForm} .selector-button[data-type='account']`);
        let subjectBtn = document.querySelector(`#${activeForm} .selector-button[data-type='subject']`);
        let collectionBtn = document.querySelector(`#${activeForm} .selector-button[data-type='collection']`);

        setCurrentTime(dateTimeBtn, workspace.create);
        setDefaultLedger(householdBtn, workspace.create);
        setDefaultCategory(categoryBtn, workspace.create);
        setDefaultAccount(accountBtn, workspace.create);
        setDefaultSubject(subjectBtn, workspace.create);
        setDefaultCollection(collectionBtn, workspace.create);

        const amountEl = document.querySelector(`#${activeForm} .amount-button`);
        amountEl.textContent = workspace.create.amount.toFixed(2);
        const calculationEl = document.querySelector(`#${activeForm} .calculation`);
        calculationEl.textContent = workspace.create.calculation;
        const tagInputEl = document.querySelector(`#${activeForm} .tag-input`);
        tagInputEl.textContent = "";
        const tagSuggestionsEl = document.querySelector(`#${activeForm} .tag-suggestions`);
        tagSuggestionsEl.textContent = "";
        const taggedEl = document.querySelector(`#${activeForm} .tagged`);
        taggedEl.innerHTML = "";
        const notesEl = document.querySelector(`#${activeForm} textarea[id$='notes']`);
        notesEl.value = workspace.create.notes;

      } else {
        activeForm = workspace.create.inputType + "-form";
      }

      // Automatically bring up amount-selector
      const amountRowEl = document.querySelector(`#${activeForm} .amount-row`);
      prevLastButton = lastButton; // keep track of the previous button pressed
      lastButton = amountRowEl;
      setTimeout(() => {
        showSelector('amount');
        lastButton.classList.add("amount-active");
      }, 10);

      const secondBtn = document.getElementById("second-btn-nav");
      secondBtn.textContent = currentLang === "en" ? "Reset" : "重置";
      secondBtn.style.background = "rgb(from var(--light-grey) r g b / 1)";
      secondBtn.style.color = "var(--text)";

      subWorkspace = workspace.create;
    } else { // when loading an existing entry
      if (options.mode === 'loadExistingEntry') {
        loadEntryIntoWorkspace(options.repoId, options.transactionId);
      }
      subWorkspace = workspace.transactions[options.transactionId];

      const secondBtn = document.getElementById("second-btn-nav");
      secondBtn.textContent = currentLang === "en" ? "Delete" : "删除";
      secondBtn.style.background = "color-mix(in srgb, var(--red) 5%, var(--bg) 95%)";
      secondBtn.style.color = "var(--red)";
    }

    document.querySelectorAll(".tag-input-container").forEach(container => {
      const suggestionsDiv = container.querySelector(".tag-suggestions");
      suggestionsDiv.innerHTML = "";
    }); // clear prior suggestions when loading a different entry

    document.querySelectorAll(".merchant-input-container").forEach(container => {
      const suggestionsDiv = container.querySelector(".merchant-suggestions");
      suggestionsDiv.innerHTML = "";
    }); // clear prior suggestions when loading a different entry

    switchTab(subWorkspace.inputTypeIndex, 'auto');

    // prepare date time selector columns in advance
    ScrollToSelectItem(datetimeSelector.querySelector(".year-col"), subWorkspace.inputTransactionTimeRaw.yyyy);
    ScrollToSelectItem(datetimeSelector.querySelector(".month-col"), subWorkspace.inputTransactionTimeRaw.mm);
    updateDayColumn();
    ScrollToSelectItem(datetimeSelector.querySelector(".day-col"), subWorkspace.inputTransactionTimeRaw.dd);
    ScrollToSelectItem(datetimeSelector.querySelector(".hour-col"), subWorkspace.inputTransactionTimeRaw.hh);
    ScrollToSelectItem(datetimeSelector.querySelector(".minute-col"), subWorkspace.inputTransactionTimeRaw.min);

    document.getElementById("bookmark-btn-headerbar").style.display = "none";
    const pinBtn = document.getElementById("pin-btn-headerbar");
    pinBtn.style.display = "block";
    pinBtn.onclick = () => pinEntry(subWorkspace);

    const saveBtn = document.getElementById("save-btn-headerbar");
    saveBtn.style.display = "block";
    saveBtn.onclick = () => saveEntry();

    const nav = document.getElementById("transaction-nav")
    nav.style.display = "flex";
    nav.style.zIndex = target.style.zIndex; // use same zIndex as the transaction page
    document.getElementById("second-btn-nav").onclick = handleTransactionSecondaryAction;

    document.querySelectorAll('.form-row label').forEach(label => {
      label.style.width = (currentLang === 'zh') ? '8%' : '15%';
      label.style.textAlign = (currentLang === 'zh') ? 'center' : 'right';
    });

  } else if (latestPage === "rewards-hub") {
    const scroll = document.getElementById("rewards-hub-scroll");

    // Clear previous content
    scroll.innerHTML = "";

    // Render reward accounts section
    const loyaltySection = document.createElement("div");
    loyaltySection.className = "rewards-section";
    loyaltySection.innerHTML = `
      <div class="section-header">
        <div class="section-title">${t.loyaltyPrograms}</div>

        <div class="section-actions">
          <button class="section-manage-btn" onclick="toggleAddLoyaltyForm()">添加</button>
          
          <div class="lp-sort-control">
            <button class="section-manage-btn" id="lp-sort-btn" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="lp-sort-popup" onclick="showSortOptions()"></button>
            <div id="lp-sort-popup" class="lp-sort-popup" role="menu">
              <button class="lp-sort-option" type="button" role="menuitemradio" data-sort-mode="custom" onclick="setLoyaltySortMode('custom')">${t.loyaltySortCustom}</button>
              <button class="lp-sort-option" type="button" role="menuitemradio" data-sort-mode="az" onclick="setLoyaltySortMode('az')">A-Z</button>
              <button class="lp-sort-option" type="button" role="menuitemradio" data-sort-mode="expiry" onclick="setLoyaltySortMode('expiry')">${t.loyaltySortExpiry}</button>
            </div>
          </div>

          <button id="loyalty-toggle-all-btn" class="section-manage-btn" onclick="toggleAllRewards(this, 'loyalty')">显示全部</button>
        </div>
      </div>

      <div id="rewards-hub-loyaltyprograms"></div>

      <!-- Inline add form (initially hidden) -->
      <div id="loyalty-add-form" class="hidden"></div>
    `;
    scroll.appendChild(loyaltySection);
    await renderRewardsHubLoyaltyPrograms();

    // Render credit card section
    const creditSection = document.createElement("div");
    creditSection.className = "rewards-section";
    creditSection.innerHTML = `
      <div class="section-header">
        <div class="section-title">${t.creditCards}</div>

        <div class="section-actions">
          <button class="section-manage-btn" onclick="prepareRepoTabs('accounts', 'accounts', translations[currentLang].navAccounts)">
            管理
          </button>

          <button class="section-manage-btn" onclick="toggleAllRewards(this, 'credit')">
            显示全部
          </button>
        </div>
      </div>

      <div id="rewards-hub-creditcards"></div>
    `;
    scroll.appendChild(creditSection);
    renderRewardsHubCreditCards();

  } else if (latestPage === "accounts") {
    loadAccounts(options.activeRepoId);

    const settingsBtn = document.getElementById("accounts-settings-btn");
    const menu = document.getElementById("accounts-settings-menu");
    const addAction = document.getElementById("accounts-add-action");
    settingsBtn.style.display = "block";
    settingsBtn.onclick = () => {
      menu.hidden = !menu.hidden;
      settingsBtn.setAttribute("aria-expanded", String(!menu.hidden));
    };
    addAction.textContent = currentLang === "zh" ? "新增账户" : "Add account";
    addAction.onclick = () => {
      if (accountManagementBusy) {
        showStatusMessage(currentLang === "zh" ? "正在保存账户更改，请稍候。" : "Saving account changes. Please wait.", "error");
        return;
      }
      menu.hidden = true;
      settingsBtn.setAttribute("aria-expanded", "false");
      showPage("account-add", currentLang === "zh" ? "新增账户" : "Add Account", { activeRepoId: options.activeRepoId, mode: "main" });
    };

  } else if (latestPage === "account-detail") {
    const { activeRepoId, accountType, accountId } = options;
    attachEntryGestures(target, async () => {
      if (latestPage !== "account-detail") return;
      const { activeRepoId, accountType, accountId } = latestOptions;
      const activeTab = document.querySelector("#account-detail-tabs .account-tab-btn.active");
      renderAccountDetailContent(activeRepoId, accountType, accountId, activeTab?.dataset.tab || "all");
    });

    renderAccountTabs(activeRepoId, accountType, accountId, "account-detail-tabs", {
      mode: "detail",
      onTabClick: (key) => {
        renderAccountDetailContent(activeRepoId, accountType, accountId, key);
      }
    });

    renderAccountDetailContent(activeRepoId, accountType, accountId);

    const manageBtn = document.getElementById("manage-btn-headerbar");
    manageBtn.style.display = "block";

    manageBtn.onclick = () => {
      showPage("account-edit", "Edit " + title, { activeRepoId, accountType, accountId });
    };

    const addBtn = document.getElementById("add-btn-headerbar");
    addBtn.style.display = "block";

    addBtn.onclick = () => showPage("create", "navTransaction");
    enableAccountTitleFit();

  } else if (latestPage === "account-edit") {
    const { activeRepoId, accountType, accountId } = options;

    // Render the edit UI
    renderAccountEditPage(activeRepoId, accountType, accountId);

    // Show Save button
    const saveBtn = document.getElementById("save-btn-headerbar");
    saveBtn.style.display = "block";
    saveBtn.onclick = async () => {
      await saveAccountEdits(activeRepoId, accountType, accountId);
    };
    enableAccountTitleFit();

  } else if (latestPage === "account-add") {

    const { activeRepoId, mode, accountType, accountId } = options;
    renderAccountAddPage({ activeRepoId, mode, accountType, accountId });

    // Show Save button
    const saveBtn = document.getElementById("save-btn-headerbar");
    saveBtn.style.display = "block";
    saveBtn.onclick = async () => {
      await saveAccountAdd({ activeRepoId, mode, accountType, accountId });
    };

  } else if (latestPage === "manage-labels") {
    loadLabels(options.activeRepoId, options.task, options.type, options.title);

    const orderBtn = document.getElementById("manage-btn-headerbar");
    orderBtn.style.display = "block";
    orderBtn.onclick = () => {
      prepareRepoTabs('order-labels', options.type, options.title);
    };

  } else if (latestPage === "order-labels") {
    loadLabels(options.activeRepoId, options.task, options.type, options.title);

    const deleteBtn = document.getElementById("delete-btn-headerbar");
    deleteBtn.style.display = 'block';

  } else if (latestPage === "filtered-entries") {

    if (options.kanbanIndex == 0) {
      const filters = getDateRange('upToToday');
      const [, month, day] = filters.dateTo.split("-").map(Number);
      const todayLabel = currentLang === "zh"
        ? `${String(month).padStart(2, "0")}月${String(day).padStart(2, "0")}日`
        : `${monthNames.en[month - 1].slice(0, 3)} ${String(day).padStart(2, "0")}`;
      document.getElementById("app-title").textContent = "";
      document.getElementById("return-btn").textContent = translations[currentLang].today + " " + todayLabel;

      document.getElementById("search-btn-headerbar").style.display = "block";

      const addBtn = document.getElementById("add-btn-headerbar");
      addBtn.style.display = "block";

      addBtn.onclick = () => showPage("create", "navTransaction");
    }

    await renderFilteredEntriesPage(options);
    attachEntryGestures(target, () => {
      const index = findFilteredEntriesHistoryIndex();
      if (index !== -1) return renderFilteredEntriesPage(historyStack[index][2]);
    }, (e, el) => {
      const kanbanIndex = Number(el.dataset.kanbanIndex);
      const scrollEl = findScrollEl(el);
      const dy = e.changedTouches[0].clientY - el._scrollStartY;
      const endAtTop = scrollEl.scrollTop <= 0;
      const endAtBottom = scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight;
      if (el._startAtTop && endAtTop && dy > 40 && (kanbanIndex === 1 || kanbanIndex === 2)) {
        loadNextRange(el);
      } else if (el._startAtBottom && endAtBottom && dy < -40 && (kanbanIndex === 1 || kanbanIndex === 2)) {
        loadPreviousRange(el);
      }
    });

  } else if (latestPage === "grocery-search") {
    document.getElementById("manage-btn-headerbar").style.display = "block";
    disablePageSwipe(target);
    try {
      await RenderGrocerySearch();
    } catch (error) {
      console.error("Failed to open grocery search:", error);
      showStatusMessage(currentLang === "zh" ? "无法打开购物搜索，请检查本地数据。" : "Cannot open grocery search. Check local data.", "error", 8000);
    }

  } else if (latestPage === "inventory") {
    disablePageSwipe(target);
    try {
      renderInventoryPage();
    } catch (error) {
      console.error("Failed to open inventory:", error);
      showStatusMessage(currentLang === "zh" ? "无法打开库存，请检查账本数据。" : "Cannot open inventory. Check ledger data.", "error", 8000);
    }

  } else { // for all other pages

  }

  if (latestPage === "settings") {
    document.getElementById("settings-welcome").textContent = `${t.welcome}${window.currentUserLogin}`;
    document.getElementById("settings-subtitle").textContent = t.settingsSubtitle;
    document.getElementById("settings-entries-label").textContent = t.settingsEntriesLabel;
    document.getElementById("settings-entries-unit").textContent = t.settingsEntriesUnit;
    document.getElementById("settings-days-label").textContent = t.settingsDaysLabel;
    document.getElementById("settings-days-unit").textContent = t.settingsDaysUnit;

    let earliestEntryDate = null;
    let entryCount = 0;
    for (const repoEntries of Object.values(localLedgerDataMap)) {
      if (!repoEntries) continue;

      for (const entry of Object.values(repoEntries)) {
        if (!entry?.transactionTime) continue;
        const transactionDate = new Date(entry.transactionTime.replace(" ", "T"));
        if (Number.isNaN(transactionDate.getTime())) continue;

        entryCount += 1;
        const entryDate = makeLocalDate(
          transactionDate.getFullYear(),
          transactionDate.getMonth() + 1,
          transactionDate.getDate()
        );
        if (!earliestEntryDate || entryDate < earliestEntryDate) {
          earliestEntryDate = entryDate;
        }
      }
    }

    const today = new Date();
    const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    let earliestEntryUtc = null;
    if (earliestEntryDate) {
      const date = new Date(0);
      date.setUTCHours(0, 0, 0, 0);
      date.setUTCFullYear(earliestEntryDate.getFullYear(), earliestEntryDate.getMonth(), earliestEntryDate.getDate());
      earliestEntryUtc = date.getTime();
    }
    const loggingDays = earliestEntryUtc === null
      ? 0
      : Math.max(0, Math.floor((todayUtc - earliestEntryUtc) / 86400000) + 1);

    document.getElementById("settings-entry-count").textContent = entryCount.toLocaleString();
    document.getElementById("settings-days-count").textContent = loggingDays.toLocaleString();
  }

  renderPinnedBubbles();
}
window.showPage = showPage;

async function goBack() {
  flushAutoSave();
  closeSelector();

  if (historyStack.length > 1) {
    const pagesWrapper = document.getElementById("pages-wrapper");
    const stackLayout = pagesWrapper.classList.contains("page-stack-layout");
    if (latestPage.includes("create")) { // when creating an entry
      const target = document.getElementById("transaction-page");
      target.style.transform = "translateX(110%)";
    } else {
      const target = document.getElementById(latestPage + "-page");
      target.style.transform = "translateX(110%)";
    }
    const currentTarget = getStackPageElement(latestPage);
    if (stackLayout && !currentTarget?.dataset.pageSwipeDismissed) {
      previewPageStackReturn(currentTarget, true);
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    pageStackDeparting = null;
    if (currentTarget) delete currentTarget.dataset.pageSwipeDismissed;
    historyStack.pop(); // remove current page

    const [prevPage, prevTitle, prevOptions] = historyStack[historyStack.length - 1]; // get the previous entry

    pageStackReturning = true;
    showPage(prevPage, prevTitle, prevOptions);
  }
}

function findScrollEl(el) {
  return el.querySelector(".scroll") || el;
}

let currentMonthState = {
  year: null,
  month: null
};

function findFilteredEntriesHistoryIndex() {
  for (let i = historyStack.length - 1; i >= 0; i--) {
    if (historyStack[i][0] === "filtered-entries") return i;
  }
  return -1;
}

let filteredEntriesRenderVersion = 0;

async function renderFilteredEntriesPage(options) {
  const version = ++filteredEntriesRenderVersion;
  if (kanbanEntryGrouping.kanbanIndex !== options.kanbanIndex) {
    kanbanEntryGrouping = { kanbanIndex: options.kanbanIndex, mode: "month", collapsed: new Set() };
  }
  if (options.kanbanIndex == 3) options.filters = getDateRange("upcoming");
  const filters = options.kanbanIndex == 0 ? getDateRange("upToToday") : options.filters;
  const entries = await getFilteredEntries(filters);
  if (version !== filteredEntriesRenderVersion) return;

  if (options.kanbanIndex != 0) {
    const [year, month] = options.filters.dateFrom.split("-");
    currentMonthState.year = Number(year);
    currentMonthState.month = Number(month);
  }
  document.getElementById("filtered-entries-page").dataset.kanbanIndex = options.kanbanIndex;
  showFilteredEntries(entries, { today: options.kanbanIndex == 0, upcoming: options.kanbanIndex == 3 });
}

function loadPreviousRange(el) {
  const kanbanIndex = Number(el.dataset.kanbanIndex);
  if (kanbanIndex === 1) {
      shiftMonth(-1);
  } else {
      shiftYear(-1);
  }
}

function loadNextRange(el) {
  const kanbanIndex = Number(el.dataset.kanbanIndex);
  if (kanbanIndex === 1) {
      shiftMonth(1);
  } else {
      shiftYear(1);
  }
}

async function shiftMonth(delta) {
  const index = findFilteredEntriesHistoryIndex();
  if (index === -1) return;
  const entry = historyStack[index];
  // Update current month state
  currentMonthState.month += delta;

  if (currentMonthState.month > 12) {
    currentMonthState.month = 1;
    currentMonthState.year++;
  }
  if (currentMonthState.month < 1) {
    currentMonthState.month = 12;
    currentMonthState.year--;
  }

  // Build new date range
  const y = currentMonthState.year;
  const m = String(currentMonthState.month).padStart(2, "0");

  const dateFrom = `${y}-${m}-01`;
  const dateTo = `${y}-${m}-${daysInMonth(y, currentMonthState.month)}`;

  // Fetch and display
  entry[2].filters = { ...entry[2].filters, dateFrom, dateTo };

  function formatMonthTitle(year, month, currentLang) {
    if (currentLang === "zh") {
      return `${year}年${month}月`;
    } else {
      return `${monthNames.en[month - 1].slice(0, 3)} ${year}`;
    }
  }

  // Update title
  const titleText = formatMonthTitle(currentMonthState.year, currentMonthState.month, currentLang);
  entry[1] = titleText;
  if (index === historyStack.length - 1) {
    latestTitle = titleText;
    document.getElementById("app-title").textContent = titleText;
  }
  await renderFilteredEntriesPage(entry[2]);
}

async function shiftYear(delta) {
  const index = findFilteredEntriesHistoryIndex();
  if (index === -1) return;
  const entry = historyStack[index];
  currentMonthState.year += delta;

  // Build new date range
  const y = currentMonthState.year;
  const dateFrom = `${y}-01-01`;
  const dateTo   = `${y}-12-31`;

  // Fetch + render
  entry[2].filters = { ...entry[2].filters, dateFrom, dateTo };

  function formatYearTitle(year, currentLang) {
  if (currentLang === "zh") {
      return `${year}年`;
    } else {
      return `Year ${year}`;
    }
  }

  // Update title
  const titleText = formatYearTitle(y, currentLang);
  entry[1] = titleText;
  if (index === historyStack.length - 1) {
    latestTitle = titleText;
    document.getElementById("app-title").textContent = titleText;
  }
  await renderFilteredEntriesPage(entry[2]);
}

function renderAlertCenter() {
  const t = translations[currentLang];
  const alertItems = buildAlertItems();
  const container = document.getElementById("alert-center");

  if (alertItems.length === 0) {
    container.style.display = "none";
    return;
  }

  container.style.display = "block";

  container.innerHTML = `
    <div class="home-section-title">${t.alerts}</div>
    <div class="alert-items">
      ${alertItems.map(item => `
        <div class="alert-item alert-item--${item.urgent ? "urgent" : "upcoming"}"
             onclick="${item.onclick}">
          <span>${item.text}</span>
        </div>
      `).join("")}
    </div>
  `;
}

function buildAlertItems() {
  const t = translations[currentLang];

  let overdueCount = 0;
  let due7Count = 0;
  let due15Count = 0;

  let lpDaysToWarn = 90;
  let lpExpired = 0; // loyalty program
  let lpDue1 = 0; // within 45 days
  let lpDue2 = 0; // within 90 days

  for (const repoId in settingsMap) {
    const repo = settingsMap[repoId];

    /* --- CREDIT CARD ALERTS --- */
    for (const type of accountTypes) {
      if (type !== "creditCards") continue;

      const list = repo.accounts[type] || [];
      for (const acc of list) {
        const { statementDate, dueDate, id } = acc;
        if (!statementDate || !dueDate) continue;

        const today = getTodayInTimeZone(acc.timeZoneOffset);
        const { cycleStart, dueDate: actualDue } =
          getCycleDates(statementDate, dueDate, acc.timeZoneOffset, today);

        const paid = isCyclePaid(repoId, type, id, cycleStart);
        if (paid) continue;

        const diffDays = (actualDue - today) / 86400000;

        if (diffDays < 0) overdueCount++;
        else if (diffDays <= 7) due7Count++;
        else if (diffDays <= 15) due15Count++;
      }
    }

    /* --- LOYALTY PROGRAM ALERTS --- */
    const lps = repo.accounts.loyaltyPrograms || [];
    for (const lp of lps) {
      if (!lp.expiry) continue;

      const exp = parseCalendarDate(lp.expiry);
      if (!exp) continue;

      const diffDays = (exp - getTodayInTimeZone(lp.timeZoneOffset)) / 86400000;

      if (diffDays < 0) lpExpired++;
      else if (diffDays <= lpDaysToWarn / 2) lpDue1++;
      else if (diffDays <= lpDaysToWarn) lpDue2++;
    }
  }

  const items = [];

  /* --- CREDIT CARD ALERT ROW --- */
  if (overdueCount > 0 || due7Count > 0 || due15Count > 0) {
    const parts = [];

    if (overdueCount > 0) {
      parts.push(
        `<span style="color: var(--red); font-weight: 600;">${overdueCount}</span> 张信用卡已逾期`
      );
    }

    if (due7Count > 0) {
      parts.push(
        `<span style="color: var(--red); font-weight: 600;">${due7Count}</span> 张信用卡将在 7 天内到期`
      );
    }

    if (due15Count > 0) {
      parts.push(
        `<span style="font-weight: 600;">${due15Count}</span> 张信用卡将在 15 天内到期`
      );
    }

    items.push({
      text: `您有 ${parts.join(t.comma)}`,
      urgent: overdueCount > 0 || due7Count > 0,
      onclick: `prepareRepoTabs('accounts', 'accounts', translations[currentLang].navAccounts)`
    });
  }

  /* --- LOYALTY PROGRAM ALERT ROW --- */
  if (lpExpired > 0 || lpDue1 > 0 || lpDue2 > 0) {
    const parts = [];

    if (lpExpired > 0) {
      parts.push(
        `<span style="color: var(--red); font-weight: 600;">${lpExpired}</span> 个会员已过期`
      );
    }

    if (lpDue1 > 0) {
      parts.push(
        `<span style="color: var(--red); font-weight: 600;">${lpDue1}</span> 个会员将在 ${Math.ceil(lpDaysToWarn / 2)} 天内过期`
      );
    }

    if (lpDue2 > 0) {
      parts.push(
        `<span style="font-weight: 600;">${lpDue2}</span> 个会员将在 ${Math.ceil(lpDaysToWarn)} 天内过期`
      );
    }

    items.push({
      text: `您有 ${parts.join(t.comma)}`,
      urgent: lpExpired > 0 || lpDue1 > 0,
      onclick: `showPage('rewards-hub', 'Rewards Hub')`
    });
  }

  return items;
}


async function deleteEntry(repoId, entryId) {
  // Load entries array for this repo
  const localLedgerData = localLedgerDataMap[repoId];
  if (!localLedgerData) return;

  const entry = localLedgerData[entryId];
  if (!entry) return;

  // Remove from local data
  delete localLedgerData[entryId];

  removeEntryFromTagMap(settingsMap, repoId, entry);
  const merchantMap = settingsMap[repoId].merchants;
  if (entry.merchant && merchantMap &&
      Object.prototype.hasOwnProperty.call(merchantMap, entry.merchant)) {
    merchantMap[entry.merchant] = merchantMap[entry.merchant].filter(id => id !== entryId);
    if (!merchantMap[entry.merchant].length) delete merchantMap[entry.merchant];
  }
  const itemMap = settingsMap[repoId].items;
  for (const item of entry.items || []) {
    const name = String(item?.name ?? "").trim();
    if (!name || !itemMap || !Object.prototype.hasOwnProperty.call(itemMap, name)) continue;
    itemMap[name] = itemMap[name].filter(id => id !== entryId);
    if (!itemMap[name].length) delete itemMap[name];
  }

  settingsMap[repoId].updatedAt = nextSyncTimestamp(settingsMap[repoId].updatedAt ?? 0);

  // Persist both
  await saveLocalJsonData("localLedgerDataMap.json", localLedgerDataMap);
  await saveLocalJsonData("ledger-settings.json", settingsMap);

  queueSyncChange({ repoId }, `删除账目：${entry.transactionTime} · ${entry.amount}`, `Deleted entry: ${entry.transactionTime} · ${entry.amount}`);
}

function removeEntryFromTagMap(settingsMap, repoId, entry) {
  const tagMap = settingsMap[repoId].tags;
  if (!tagMap) return;

  const entryId = entry.entryId;
  const tags = entry.tags || [];

  for (const tag of tags) {
    const list = tagMap[tag];
    if (!list) continue;

    // Remove the entryId from this tag list
    tagMap[tag] = list.filter(id => id !== entryId);

    // If empty → remove the tag entirely
    if (tagMap[tag].length === 0) {
      delete tagMap[tag];
    }
  }

}

function loadEntryIntoWorkspace(repoId, entryId) {
  const t = translations[currentLang];

  const e = localLedgerDataMap[repoId][entryId];

  const entryAccount = (id, name, currency) => findAccountById(repoId, id) || {
    type: settingsMap[repoId].defaults[e.type]?.accountType || accountTypes[0],
    account: { id, name, currency },
    unresolved: true
  };

  let ws = {};

  ws.entryId = e.entryId;
  ws.amount = Number(e.amount) || 0;
  ws.notes = e.notes || "";
  ws.merchant = e.merchant || "";
  ws.items = [...(e.items || [])];
  ws.tags = [...(e.tags || [])];
  ws.inputTransactionTime = e.transactionTime;
  ws.repoId = e.repoId;

  if (e.type === "income" || e.type === "expense") {
    ws.inputType = e.type;
    ws.inputTypeIndex = transactionTypes.indexOf(e.type);
    ws[e.type] = {};

    ws[e.type].primaryCategory = e.primaryCategory;
    ws[e.type].secondaryCategory = e.secondaryCategory;
    ws[e.type].catInnerHTML = e.catInnerHTML;

    ws[e.type].accountInfo = entryAccount(e.accountId, e.account, e.currency);

    ws[e.type].subject = e.subject || "";
    ws[e.type].collection = e.collection || "";
  }

  else if (e.type === "transfer") {
    ws.inputType = e.type;
    ws.inputTypeIndex = transactionTypes.indexOf(e.type);
    ws.transfer = {};

    ws.transfer.sameCurrency = e.sameCurrency;

    ws.transfer.fromAccountInfo = entryAccount(e.fromAccountId, e.fromAccount, e.fromCurrency);
    ws.transfer.toAccountInfo = entryAccount(e.toAccountId, e.toAccount, e.toCurrency);

    ws.transfer.toAmount = Number(e.toAmount) || 0;
  }

  else if (e.type === "balance") {
    ws.inputType = e.type;
    ws.inputTypeIndex = transactionTypes.indexOf(e.type);
    ws.balance = {};

    ws.balance.accountInfo = entryAccount(e.accountId, e.account, e.currency);
  }

  // Save workspace buffer
  workspace.transactions[e.entryId] = ws;
}

function prepareRepoTabs(task, type, title, activeRepoId = selectedRepos.activeLedgerRepo.id) {

  const repoList = selectedRepos.ledgerRepos;

  if (repoList.length > 1) {
    const tabContainer = document.getElementById(task + "-repo-tabs");
    tabContainer.innerHTML = ""; // clear old buttons

    for (const repo of repoList) {
      const btn = document.createElement("button");
      btn.className = "tab-btn";
      btn.dataset.id = repo.id;
      btn.textContent = repo.name; // repo name

      // Mark active
      if (repo.id === activeRepoId) {
        btn.classList.add("active");
      }

      // Click handler
      btn.addEventListener("click", () => {
        activeRepoId = repo.id;

        // Update UI
        document.querySelectorAll("#" + task + "-repo-tabs .tab-btn")
          .forEach(b => b.classList.remove("active"));
        btn.classList.add("active");

        // Load labels/settings for this repo
        loadLabels(activeRepoId, task, type, title);

        // Store active repo on page
        const page = document.getElementById(task + "-page");
        page.dataset.activeRepoId = activeRepoId;
      });

      tabContainer.appendChild(btn);
    }
  }

  // Set active repo on page
  const page = document.getElementById(task + "-page");
  page.dataset.activeRepoId = activeRepoId;

  // Auto-load labels for these tasks
  if (task === "accounts" || task === "manage-labels" || task === "order-labels") {
    showPage(task, title, { activeRepoId, task, type, title });
  }
}
window.prepareRepoTabs = prepareRepoTabs;

function getTransactionAccountFields(entry) {
  if (entry.type === "transfer") {
    return [["fromAccount", "fromCurrency", "fromAccountId"], ["toAccount", "toCurrency", "toAccountId"]];
  }
  return ["income", "expense", "balance"].includes(entry.type)
    ? [["account", "currency", "accountId"]] : [];
}

function migrateTransactionAccountIds(repoId) {
  const accounts = accountTypes.flatMap(type =>
    (settingsMap[repoId].accounts[type] || []).flatMap(account => [account, ...(account["sub-accounts"] || [])])
  );
  const existingIds = new Set(accounts.map(account => account.id).filter(Boolean));
  const generatedIds = [];
  const links = [];
  let accountsChanged = 0;
  for (const account of accounts) {
    if (account.id) continue;
    let id;
    do { id = crypto.randomUUID(); } while (existingIds.has(id));
    account.id = id;
    existingIds.add(id);
    generatedIds.push(id);
    accountsChanged++;
  }
  let changed = 0;
  let unresolved = 0;
  for (const [entryKey, entry] of Object.entries(localLedgerDataMap[repoId])) {
    for (const [nameField, currencyField, idField] of getTransactionAccountFields(entry)) {
      if (entry[idField]) {
        if (!findAccountById(repoId, entry[idField])) unresolved++;
        continue;
      }
      const candidates = accounts.filter(account =>
        account.name === entry[nameField] && account.currency === entry[currencyField]);
      if (candidates.length === 1 && candidates[0].id &&
          accounts.filter(account => account.id === candidates[0].id).length === 1) {
        entry[idField] = candidates[0].id;
        links.push({ entryKey, field: idField, id: candidates[0].id });
        changed++;
      } else {
        unresolved++;
      }
    }
  }
  return { changed, accountsChanged, unresolved, generatedIds, links };
}

function getAccountMatches(repoId) {
  const groups = accountTypes.flatMap(type =>
    (settingsMap[repoId].accounts[type] || []).map(account => ({ type, account }))
  );
  const accounts = groups.flatMap(({ type, account }) => {
    const children = account["sub-accounts"] || [];
    return (children.length ? children : [account]).map(item => ({
        id: item.id,
        name: item.name,
        currency: item.currency,
        type,
        parent: item === account ? null : account.name,
        source: item
      }));
  });
  const matches = [];
  for (const entry of Object.values(localLedgerDataMap[repoId] || {})) {
    const sides = getTransactionAccountFields(entry);
    for (const [nameField, currencyField, idField] of sides) {
      const linkedId = entry[idField];
      let candidates;
      if (linkedId) {
        const found = findAccountById(repoId, linkedId);
        candidates = found ? [{
          id: found.account.id,
          name: found.account.name,
          currency: found.account.currency,
          type: found.type,
          parent: found.parent?.name || null,
          source: found.account
        }] : [];
      } else {
        candidates = accounts.filter(account => account.name === entry[nameField] && account.currency === entry[currencyField]);
      }
      const hasUniqueId = candidates.length === 1 && candidates[0].id &&
        !!findAccountById(repoId, candidates[0].id);
      matches.push({
        entryId: entry.entryId,
        side: nameField,
        currency: entry[currencyField],
        candidates,
        status: hasUniqueId ? (linkedId ? "linked" : "match") : "unresolved"
      });
    }
  }
  return matches;
}

function assertAccountCanHaveChildren(repoId, account) {
  const entries = localLedgerDataMap?.[repoId];
  if (!entries || !account?.id || findAccountById(repoId, account.id)?.account !== account) {
    throw new Error(currentLang === "zh" ? "无法确认账户或账本数据，请先同步后重试。" : "Cannot verify the account or ledger. Sync and try again.");
  }
  for (const entry of Object.values(entries)) {
    const fields = getTransactionAccountFields(entry);
    if (!fields.length) {
      throw new Error(currentLang === "zh" ? "存在无法识别的账单，无法确认账户归属。" : "An unrecognized entry prevents account verification.");
    }
    for (const [nameField, currencyField, idField] of fields) {
      if (entry[idField] === account.id ||
          (!entry[idField] && entry[nameField] === account.name && entry[currencyField] === account.currency)) {
        throw new Error(currentLang === "zh" ? "该主账户有直属账单，不能添加子账户。" : "This primary account has direct entries and cannot have sub-accounts.");
      }
      if (!entry[idField] && (!entry[nameField] || !entry[currencyField])) {
        throw new Error(currentLang === "zh" ? "部分账单的账户无法确定，请先检查账单。" : "Some entry accounts cannot be identified. Check the entries first.");
      }
    }
  }
}

function assertAccountCanMove(repoId, account) {
  if (!account?.id || findAccountById(repoId, account.id)?.account !== account) {
    throw new Error(currentLang === "zh" ? "无法唯一确定要移动的账户。" : "The account to move cannot be uniquely identified.");
  }
  if ((account["sub-accounts"] || []).length) {
    throw new Error(currentLang === "zh" ? "已有子账户的主账户不能移入其他账户。" : "An account with sub-accounts cannot be moved into another account.");
  }
  if (getAccountMatches(repoId).some(match =>
    match.status === "unresolved" && match.candidates.some(candidate => candidate.id === account.id))) {
    throw new Error(currentLang === "zh" ? "该账户有归属不明确的账单，请先检查账单。" : "Some entries for this account are ambiguous. Check them first.");
  }
}

async function changeAccountOrder(repoId, type, sourceId, targetId, position) {
  if (accountManagementBusy || sourceId === targetId) return;
  const zh = currentLang === "zh";
  accountManagementBusy = true;
  try {
    const accounts = settingsMap[repoId]?.accounts[type];
    const source = accounts?.find(account => account.id === sourceId);
    const target = accounts?.find(account => account.id === targetId);
    if (!source || !target) throw new Error(zh ? "账户已更改，请刷新后重试。" : "Accounts have changed. Refresh and try again.");

    if (position === "inside") {
      assertAccountCanMove(repoId, source);
      assertAccountCanHaveChildren(repoId, target);
      const warning = type === "creditCards"
        ? (zh ? "\n原信用卡的账单日、还款日、信用额度、额度提醒、时区及已还清记录将被丢弃，改用目标主账户设置。" : "\nThe original card's statement date, due date, credit limit, credit alert, time zone and paid records will be discarded in favor of the target account's settings.")
        : "";
      if (!confirm(zh
        ? `将“${source.name}”移入“${target.name}”作为子账户？名称、货币、图标、备注及原有账单会保留。${warning}`
        : `Move "${source.name}" into "${target.name}" as a sub-account? Its name, currency, icon, notes and entries will be retained.${warning}`)) return;
      assertAccountCanMove(repoId, source);
      assertAccountCanHaveChildren(repoId, target);
      accounts.splice(accounts.indexOf(source), 1);
      delete source["sub-accounts"];
      if (type === "creditCards") {
        for (const field of ["statementDate", "dueDate", "creditLimit", "creditAlertThreshold", "timeZoneOffset", "paidStatus"]) delete source[field];
      }
      if (!target["sub-accounts"]) target["sub-accounts"] = [];
      target["sub-accounts"].push(source);
      for (const [defaults, defaultType, defaultName, defaultIcon] of accountDefaultFields(settingsMap[repoId])) {
        if (defaults[defaultType] === type && defaults[defaultName] === target.name &&
            !findSelectedAccount(repoId, type, target.name, false)) {
          defaults[defaultName] = source.name;
          defaults[defaultIcon] = source.icon || "";
        }
      }
    } else {
      accounts.splice(accounts.indexOf(source), 1);
      const targetIndex = accounts.indexOf(target);
      accounts.splice(targetIndex + (position === "after" ? 1 : 0), 0, source);
    }

    const expectedOrder = accounts.map(account => account.id);
    settingsMap[repoId].updatedAt = Math.max(Date.now(), (settingsMap[repoId].updatedAt || 0) + 1);
    await saveLocalJsonData("ledger-settings.json", settingsMap);
    queueSyncChange({ repoId }, `调整账户：${source.name}`, `Reordered or moved account: ${source.name}`);
    const synced = settingsMap[repoId]?.accounts[type] || [];
    if (JSON.stringify(synced.map(account => account.id)) !== JSON.stringify(expectedOrder) ||
        (position === "inside" && !synced.find(account => account.id === targetId)?.["sub-accounts"]?.some(account => account.id === sourceId))) {
      throw new Error(zh ? "同步覆盖了账户更改，请检查同步状态。" : "Sync overwrote the account change. Check sync status.");
    }
    if (position === "inside") {
      assertAccountCanHaveChildren(repoId, synced.find(account => account.id === targetId));
    }
    showStatusMessage(zh ? "账户已更新" : "Accounts updated", "success");
  } catch (error) {
    console.error("Failed to update account order or hierarchy", error);
    showStatusMessage(error.message || (zh ? "账户更新失败，请检查同步状态。" : "Account update failed. Check sync status."), "error", 8000);
  } finally {
    accountManagementBusy = false;
    if (latestPage === "accounts" &&
        document.getElementById("accounts-container").dataset.activeRepoId === String(repoId)) {
      loadAccounts(repoId);
    }
  }
}

document.addEventListener("click", event => {
  const menu = document.getElementById("accounts-settings-menu");
  const button = document.getElementById("accounts-settings-btn");
  if (!menu.hidden && !menu.contains(event.target) && !button.contains(event.target)) {
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
  }
});
document.addEventListener("keydown", event => {
  const menu = document.getElementById("accounts-settings-menu");
  if (event.key === "Escape" && !menu.hidden) {
    menu.hidden = true;
    const button = document.getElementById("accounts-settings-btn");
    button.setAttribute("aria-expanded", "false");
    button.focus();
  }
});

function getAccountActivity(repoId, account, tabKey = "all", { includeFuture = false } = {}) {
  const children = account["sub-accounts"] || [];
  const allAccounts = children.length ? children : [account];
  const selected = tabKey === "all" ? allAccounts : allAccounts.filter(item => item.id === tabKey);
  const ids = new Set(selected.map(item => item.id));
  const matches = getAccountMatches(repoId);
  const unresolved = matches.some(item => item.status === "unresolved");
  const matched = matches.filter(item => item.status !== "unresolved" && ids.has(item.candidates[0].id));
  const entries = localLedgerDataMap[repoId] || {};
  const byEntry = new Map();
  for (const item of matched) {
    const entry = entries[item.entryId];
    if (!entry) continue;
    if (!byEntry.has(item.entryId)) byEntry.set(item.entryId, { entry, sides: [] });
    byEntry.get(item.entryId).sides.push(item);
  }
  const balances = new Map(selected.map(item => [item.id, { currency: item.currency, value: 0, inflow: 0, outflow: 0 }]));
  const entryFlows = new Map();
  let invalid = unresolved || !localLedgerDataMap[repoId] ||
    selected.some(item => !item.id || !item.currency);
  const now = Date.now();
  const ordered = [...byEntry.values()].sort((a, b) =>
    String(a.entry.transactionTime).localeCompare(String(b.entry.transactionTime)) ||
    String(a.entry.entryId).localeCompare(String(b.entry.entryId))
  );
  const lastTime = new Map();
  for (const { entry, sides } of ordered) {
    const time = new Date(String(entry.transactionTime || "").replace(" ", "T")).getTime();
    if (!Number.isFinite(time)) { invalid = true; continue; }
    if (!includeFuture && time > now) continue;
    for (const side of sides) {
      const id = side.candidates[0].id;
      const balance = balances.get(id);
      if (!balance || balance.currency !== side.currency) { invalid = true; continue; }
      const previous = lastTime.get(id);
      if (previous && previous.time === time && (previous.balance || entry.type === "balance")) invalid = true;
      lastTime.set(id, { time, balance: entry.type === "balance" });
      const rawAmount = side.side === "toAccount" && entry.type === "transfer"
        ? (entry.sameCurrency || (entry.sameCurrency == null && entry.fromCurrency === entry.toCurrency)
          ? entry.amount : entry.toAmount) : entry.amount;
      const amount = Number(rawAmount);
      if (rawAmount === "" || rawAmount == null || !Number.isFinite(amount)) { invalid = true; continue; }
      if (entry.type === "balance") {
        balance.value = amount;
        balance.inflow = 0;
        balance.outflow = 0;
      }
      else {
        const direction = entry.type === "income" || side.side === "toAccount" ? 1 : -1;
        const accountSign = side.candidates[0].type === "creditCards" ? -1 : 1;
        balance.value += direction * accountSign * amount;
        const flow = direction * amount;
        if (flow >= 0) balance.inflow += flow;
        else balance.outflow -= flow;
        if (!entryFlows.has(entry.entryId)) entryFlows.set(entry.entryId, { inflows: new Map(), outflows: new Map() });
        const flows = entryFlows.get(entry.entryId);
        const amounts = flow >= 0 ? flows.inflows : flows.outflows;
        amounts.set(balance.currency, (amounts.get(balance.currency) || 0) + Math.abs(flow));
      }
    }
  }
  const totals = new Map();
  const inflows = new Map();
  const outflows = new Map();
  for (const balance of balances.values()) {
    totals.set(balance.currency, (totals.get(balance.currency) || 0) + balance.value);
    inflows.set(balance.currency, (inflows.get(balance.currency) || 0) + balance.inflow);
    outflows.set(balance.currency, (outflows.get(balance.currency) || 0) + balance.outflow);
  }
  return { entries: ordered.map(item => item.entry), totals, inflows, outflows, entryFlows, invalid };
}

function formatAccountBalances(activity, markup = false) {
  if (activity.invalid) return currentLang === "zh" ? "余额不可用" : "Balance unavailable";
  const format = markup ? renderCurrencyAmount : formatCurrencyAmount;
  return [...activity.totals].map(([currency, value]) => format(value, currency)).join(" · ");
}

function getCreditAlertThreshold(account) {
  const raw = account.creditAlertThreshold;
  if (raw == null || raw === "") return { enabled: false, valid: true };
  const value = Number(raw);
  return { enabled: true, valid: Number.isFinite(value) && value >= 0, value };
}

function setupAccountAmountInput(input) {
  input.addEventListener("focus", () => {
    input.value = input.value.replace(/,/g, "");
  });
  input.addEventListener("input", () => {
    const cleaned = input.value.replace(/[^\d.]/g, "");
    const dot = cleaned.indexOf(".");
    input.value = dot < 0 ? cleaned : cleaned.slice(0, dot + 1) + cleaned.slice(dot + 1).replace(/\./g, "");
  });
  input.addEventListener("blur", () => {
    if (input.value && input.value !== "." && Number.isFinite(Number(input.value))) {
      input.value = getFormattedAmount(Number(input.value));
    }
  });
}

function createCreditAlertField(input) {
  const field = document.createElement("label");
  field.className = "account-add-field account-credit-alert";
  const prefix = document.createElement("span");
  prefix.className = "field-label";
  prefix.textContent = currentLang === "zh" ? "可用额度少于" : "Notify me when available credit is below";
  input.classList.add("field-input");
  input.placeholder = currentLang === "zh" ? "填写金额" : "Enter amount";
  field.append(prefix, input);
  if (currentLang === "zh") {
    const suffix = document.createElement("span");
    suffix.className = "field-label";
    suffix.textContent = "时提醒我";
    field.appendChild(suffix);
  }
  const hint = document.createElement("span");
  hint.className = "account-credit-alert-hint";
  hint.textContent = currentLang === "zh" ? "留空则不提醒" : "Leave blank to disable reminders";
  field.appendChild(hint);
  return field;
}

function readAccountAmount(input) {
  const value = input.value.replace(/,/g, "").trim();
  if (!value) return null;
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) || !Number.isFinite(Number(value))) return NaN;
  return Number(getFormattedAmount(Number(value)).replace(/,/g, ""));
}

function loadAccounts(repoId) {
  const target = document.getElementById("accounts-container");
  target.innerHTML = "";
  target.dataset.activeRepoId = repoId;

  const repoSettings = settingsMap[repoId];
  if (!repoSettings || !repoSettings.accounts) return;

  const accounts = repoSettings.accounts;
  const currency = baseCurrency;

  const summary = document.createElement("div");
  summary.className = "accounts-total";
  const zh = currentLang === "zh";
  const labels = zh
    ? { net: "净资产", assets: "资产", liabilities: "负债", calculating: "计算中…", unavailable: "不可用" }
    : { net: "Net assets", assets: "Assets", liabilities: "Liabilities", calculating: "Calculating…", unavailable: "Unavailable" };
  const summaryValues = {};
  for (const key of ["net", "assets", "liabilities"]) {
    const metric = document.createElement("div");
    metric.className = `accounts-total-metric accounts-total-${key}`;
    const label = document.createElement("span");
    label.textContent = key === "net" ? `${labels[key]} (${currency})` : labels[key];
    const value = document.createElement("strong");
    value.textContent = labels.calculating;
    metric.append(label, value);
    summaryValues[key] = value;
    summary.appendChild(metric);
  }
  const summaryStatus = document.createElement("div");
  summaryStatus.className = "accounts-total-status";
  summary.appendChild(summaryStatus);
  target.appendChild(summary);
  const categoryTotals = new Map();
  for (const type of accountTypes) {
    const totals = new Map();
    let invalid = false;
    for (const account of accounts[type] || []) {
      if (account.exclude) continue;
      const children = account["sub-accounts"] || [];
      for (const item of children.length ? children : [account]) {
        if (item.exclude) continue;
        const activity = getAccountActivity(repoId, { ...item, "sub-accounts": [] });
        invalid ||= activity.invalid;
        for (const [code, amount] of activity.totals) {
          totals.set(code, (totals.get(code) ?? 0) + amount);
        }
      }
    }
    categoryTotals.set(type, { totals, invalid });
  }
  const categoryValues = new Map();
  accountTypes.forEach(type => {
    const list = accounts[type];
    if (!list || list.length === 0) return;

    const group = document.createElement("section");
    group.className = "account-type-group";

    const header = document.createElement("h2");
    header.className = "account-type-header";
    const title = document.createElement("span");
    title.textContent = translations[currentLang][type];
    const subtotal = document.createElement("span");
    subtotal.className = "account-type-total";
    subtotal.textContent = `${type === "creditCards" ? labels.liabilities : labels.assets} ${labels.calculating}`;
    categoryValues.set(type, subtotal);
    header.append(title, subtotal);
    group.appendChild(header);

    const cards = document.createElement("div");
    cards.className = "account-type-cards";
    list.forEach(acc => {
      const row = createAccountRow(repoId, type, acc.id);
      attachCardSorting(row, {
        list: cards,
        selector: ".account-card",
        allowInside: true,
        canStart: e => !accountManagementBusy && !e.target.closest(".account-card-actions"),
        onDrop: (target, position) => changeAccountOrder(repoId, type, acc.id, target.dataset.accountId, position)
      });
      cards.appendChild(row);
    });
    group.appendChild(cards);
    target.appendChild(group);
  });

  Promise.all(accountTypes.map(async type => {
    const category = categoryTotals.get(type);
    const converted = await convertCurrencyTotals(category.totals, currency);
    return { type, invalid: category.invalid, ...converted };
  })).then(results => {
    if (!summary.isConnected || currency !== baseCurrency) return;
    const missing = [...new Set(results.flatMap(result => result.missing))];
    const invalid = results.some(result => result.invalid);
    const assetsUnavailable = results.some(result => result.type !== "creditCards" && (result.invalid || result.missing.length));
    const liabilitiesUnavailable = results.some(result => result.type === "creditCards" && (result.invalid || result.missing.length));
    const assets = results.filter(result => result.type !== "creditCards").reduce((sum, result) => sum + result.total, 0);
    const liabilities = results.find(result => result.type === "creditCards").total;
    summaryValues.assets.textContent = assetsUnavailable ? labels.unavailable : formatCurrencyAmount(assets, currency);
    summaryValues.liabilities.textContent = liabilitiesUnavailable ? labels.unavailable : formatCurrencyAmount(liabilities, currency);
    summaryValues.net.textContent = assetsUnavailable || liabilitiesUnavailable
      ? labels.unavailable : formatCurrencyAmount(assets - liabilities, currency);
    for (const result of results) {
      const subtotal = categoryValues.get(result.type);
      if (!subtotal) continue;
      const isLiability = result.type === "creditCards";
      const value = result.invalid || result.missing.length
        ? labels.unavailable : formatCurrencyAmount(result.total, currency);
      subtotal.textContent = `${isLiability ? labels.liabilities : labels.assets} ${value}`;
    }
    const reasons = [];
    if (invalid) reasons.push(zh ? "部分账单账户无法确定或数据无效" : "Some entries have unresolved accounts or invalid data");
    if (missing.length) reasons.push(zh ? `缺少汇率或币种：${missing.join(", ")}` : `Missing rates or currencies: ${missing.join(", ")}`);
    summaryStatus.textContent = reasons.join("；");
  }).catch(error => {
    console.error("Failed to calculate account totals", error);
    if (!summary.isConnected || currency !== baseCurrency) return;
    for (const value of Object.values(summaryValues)) value.textContent = labels.unavailable;
    for (const [type, subtotal] of categoryValues) {
      subtotal.textContent = `${type === "creditCards" ? labels.liabilities : labels.assets} ${labels.unavailable}`;
    }
    summaryStatus.textContent = zh ? "汇总计算失败" : "Failed to calculate totals";
  });
}

const iconColors = new Map();

function getIconColor(icon) {
  const image = icon.querySelector("img");
  const text = image ? "" : icon.textContent.trim();
  if (!image && !text) return Promise.resolve(null);
  const key = image ? `image:${image.src}` : `text:${text}`;
  if (iconColors.has(key)) return iconColors.get(key);

  const result = (async () => {
    if (image) {
      if (!image.complete) {
        await new Promise((resolve, reject) => {
          image.addEventListener("load", resolve, { once: true });
          image.addEventListener("error", () => reject(new Error("Icon failed to load")), { once: true });
        });
      }
      if (!image.naturalWidth) throw new Error("Icon could not be decoded");
    }

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas is unavailable");
    if (image) {
      ctx.drawImage(image, 0, 0, 64, 64);
    } else {
      ctx.font = "48px 'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, 32, 32);
    }

    const pixels = ctx.getImageData(0, 0, 64, 64).data;
    const buckets = new Map();
    let opaque = 0;
    let colorful = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 128) continue;
      const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
      const chromatic = Math.max(r, g, b) - Math.min(r, g, b) >= 45;
      const key = `${chromatic ? 1 : 0}:${r >> 5}:${g >> 5}:${b >> 5}`;
      const bucket = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0, chromatic };
      bucket.count++;
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      buckets.set(key, bucket);
      opaque++;
      if (chromatic) colorful++;
    }
    const preferColor = colorful >= opaque * 0.1;
    const dominant = [...buckets.values()]
      .filter(bucket => !preferColor || bucket.chromatic)
      .sort((a, b) => b.count - a.count)[0];
    if (!dominant) return null;
    const rgb = [dominant.r, dominant.g, dominant.b].map(value => Math.round(value / dominant.count));
    return `rgb(${rgb.join(", ")})`;
  })();
  iconColors.set(key, result);
  result.catch(() => iconColors.delete(key));
  return result;
}

function applyIconAccent(target, icon, property = "--account-accent") {
  getIconColor(icon).then(color => {
    if (color) target.style.setProperty(property, color);
  }).catch(error => {
    console.warn("Unable to extract icon color", error);
  });
}

function createAccountRow(repoId, type, accountId) {
  const t = translations[currentLang];

  const acc = settingsMap[repoId].accounts[type]
    .find(a => a.id === accountId);

  const card = document.createElement("div");
  card.className = "account-card";
  card.dataset.accountId = accountId;
  const row = document.createElement("div");
  row.className = "account-row";
  row.setAttribute("role", "button");
  row.tabIndex = 0;

  row.addEventListener("keydown", event => {
    if (event.target === row && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      row.click();
    }
  });
  const actions = document.createElement("div");
  actions.className = "account-card-actions";
  const editButton = document.createElement("button");
  editButton.type = "button";
  editButton.className = "edit-btn";
  editButton.textContent = t.edit;
  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.className = "delete-btn";
  deleteButton.textContent = t.delete;
  actions.append(editButton, deleteButton);
  actions.inert = true;
  card.append(row, actions);

  const setActionsVisible = visible => {
    card.classList.toggle("show-actions", visible);
    actions.inert = !visible;
  };
  let deleting = false;
  attachMobileGesture(card, {
    enableClick: true,
    dragMode: "immediate",
    dragDirection: "horizontal",
    onClick: e => {
      if (card.classList.contains("card-sort-source")) return;
      if (e.target.closest(".edit-btn")) {
        showPage("account-edit", currentLang === "zh" ? `编辑 ${acc.name}` : `Edit ${acc.name}`, {
          activeRepoId: repoId, accountType: type, accountId
        });
      } else if (e.target.closest(".delete-btn")) {
        if (deleting) return;
        confirmManagedAccountDeletion(repoId, type, accountId, null, {
          onStart: () => { deleting = true; deleteButton.disabled = true; },
          onFinish: () => { deleting = false; deleteButton.disabled = false; },
          onComplete: () => {
            if (latestPage === "accounts" && latestOptions.activeRepoId === repoId) loadAccounts(repoId);
          }
        });
      } else if (card.classList.contains("show-actions")) {
        setActionsVisible(false);
      } else {
        showPage("account-detail", acc.name, { activeRepoId: repoId, accountType: type, accountId });
      }
    },
    onDragStart: (e, el, startX) => {
      el._scrolling = false;
      el._startX = startX;
    },
    onDragEnd: (e, el) => {
      if (card.classList.contains("card-sort-source")) {
        delete el._startX;
        return;
      }
      const diff = el._startX - e.changedTouches[0].clientX;
      delete el._startX;
      if (diff > 40) setActionsVisible(true);
      else if (diff < -40) setActionsVisible(false);
    },
    onRightClick: () => {
      if (!card.classList.contains("card-sort-source")) setActionsVisible(true);
    }
  });

  // Sub-accounts
  const subs = acc["sub-accounts"] ?? [];
  const hasSubs = subs.length > 0;

  // Multi-currency detection
  const currencies = new Set((hasSubs ? subs : [acc]).map(item => item.currency));
  const multiCurrency = currencies.size > 1;

  const activity = getAccountActivity(repoId, acc);

  // CREDIT CARD WARNING TEXT
  let dueWarning = "";

  if (type === "creditCards") {
    const today = getTodayInTimeZone(acc.timeZoneOffset);

    const statementDay = acc.statementDate;
    const dueDay = acc.dueDate;

    if (statementDay && dueDay) {
      const { cycleStart, dueDate } = getCycleDates(statementDay, dueDay, acc.timeZoneOffset, today);
      const paid = isCyclePaid(repoId, type, accountId, cycleStart);

      if (!paid) {
        const diffDays = (dueDate - today) / 86400000;

        let redness = 0;

        if (diffDays < 0) {
          // Overdue
          const daysOver = Math.abs(diffDays);

          const text = currentLang === "zh"
            ? `已逾期 ${daysOver} 天`
            : `Overdue ${daysOver} days`;

          dueWarning = `
            <span class="due-warning" style="background-color: var(--red); color: white;">
              ${text}
            </span>
          `;

        } else {
          // Due soon with redness
          redness = Math.max(0, Math.min((15 - diffDays) / 15, 1));
          const bg = `color-mix(in srgb, var(--red) ${redness * 100}%, var(--card))`;

          const text = currentLang === "zh"
            ? `${diffDays} 天后到期`
            : `Due in ${diffDays} days`;

          // Decide text color based on redness
          const textColor = redness > 0.6 ? "white" : "var(--text)";

          dueWarning = `
            <span class="due-warning" style="background-color: ${bg}; color: ${textColor};">
              ${text}
            </span>
          `;
        }
      }
    }
  }

  row.innerHTML = `
    <div class="account-header">
      <span class="account-icon">${acc.icon ?? ""}</span>
      <div class="account-header-content">
        <div class="account-title">
          <span class="account-name"></span>
          ${hasSubs ? `<span class="subaccount-badge" aria-label="${currentLang === "zh" ? `${subs.length} 个子账户` : `${subs.length} sub-accounts`}">${subs.length}</span>` : ""}
          ${dueWarning}
        </div>
        <div class="account-sum"></div>
      </div>
    </div>
    <div class="account-notes"></div>
  `;
  applyIconAccent(row, row.querySelector(".account-icon"));
  const name = row.querySelector(".account-name");
  name.textContent = acc.name;
  name.title = acc.name;
  const amount = row.querySelector(".account-sum");
  amount.innerHTML = formatAccountBalances(activity, true);
  amount.title = formatAccountBalances(activity);
  const warning = row.querySelector(".due-warning");
  if (warning) warning.title = warning.textContent.trim();
  const threshold = getCreditAlertThreshold(acc);
  if (type === "creditCards" && threshold.enabled) {
    const badge = document.createElement("span");
    badge.className = "due-warning credit-alert-warning";
    row.querySelector(".account-title").appendChild(badge);
    const showCreditWarning = text => {
      badge.textContent = text;
      badge.title = text;
    };
    const limit = acc.creditLimit;
    const validLimit = limit != null && limit !== "" && Number.isFinite(Number(limit)) && Number(limit) >= 0;
    const validCurrency = typeof acc.currency === "string" && /^[A-Z]{3}$/.test(acc.currency);
    if (!threshold.valid || !validLimit || !validCurrency) {
      showCreditWarning(currentLang === "zh" ? "额度提醒不可用" : "Credit alert unavailable");
    } else {
      const creditActivity = getAccountActivity(repoId, acc, "all", { includeFuture: true });
      convertCurrencyTotals(creditActivity.totals, acc.currency).then(result => {
        if (!row.isConnected) return;
        if (creditActivity.invalid || result.missing.length) {
          showCreditWarning(currentLang === "zh" ? "额度提醒不可用" : "Credit alert unavailable");
        } else if (Number(limit) - result.total < threshold.value) {
          showCreditWarning(currentLang === "zh" ? "可用额度低" : "Low available credit");
        } else {
          badge.remove();
        }
      }).catch(error => {
        console.error("Failed to calculate credit alert", error);
        if (row.isConnected) showCreditWarning(currentLang === "zh" ? "额度提醒不可用" : "Credit alert unavailable");
      });
    }
  }
  const notes = [];
  if (type === "creditCards" && acc.statementDate && acc.dueDate) {
    notes.push(`${t.statementLabel} ${acc.statementDate} · ${t.dueLabel} ${acc.dueDate}`);
  }
  if (acc.notes) notes.push(acc.notes);
  if (multiCurrency) notes.push(currentLang === "zh" ? "多币种" : "Multiple currencies");
  const notesElement = row.querySelector(".account-notes");
  if (notes.length) {
    notesElement.textContent = notes.join(" · ");
    notesElement.title = notesElement.textContent;
  } else {
    notesElement.remove();
  }
  return card;
}

function renderAccountTabs(repoId, accountType, accountId, elementId, options = {}) {
  const t = translations[currentLang];

  const account = settingsMap[repoId].accounts[accountType]
    .find(a => a.id === accountId);

  const { mode = "detail", onTabClick = null } = options;
  const tabRow = document.getElementById(elementId);
  tabRow.innerHTML = "";

  const subs = account["sub-accounts"] ?? [];

  if (mode === "detail") {
    // existing behavior
    if (subs.length > 0) {
      tabRow.appendChild(
        createAccountTabButton("all", t.all, true, onTabClick, false)
      );
      subs.forEach(sub => {
        tabRow.appendChild(
          createAccountTabButton(sub.id, sub.name, false, onTabClick)
        );
      });
    }
  }

  if (mode === "edit") {
    // IMPORTANT: keys must match data-tab on panels
    tabRow.appendChild(
      createAccountTabButton("main", t.primaryAccount, true, onTabClick)
    );

    subs.forEach((sub, index) => {
      tabRow.appendChild(
        createAccountTabButton(`sub-${index}`, sub.name, false, onTabClick, true)
      );
    });
  }
}

function createAccountTabButton(key, label, active, onClick, draggable = false) {
  const btn = document.createElement("button");
  btn.className = "account-tab-btn";
  if (active) btn.classList.add("active");
  btn.textContent = label;
  btn.dataset.tab = key;

  // click behavior
  btn.addEventListener("click", () => {
    btn.parentElement.querySelectorAll(".account-tab-btn")
      .forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    if (onClick) onClick(key);
  });

  // drag behavior (edit mode only)
  if (draggable) {
    btn.draggable = true;

    btn.addEventListener("dragstart", (e) => {
      e.dataTransfer.setData("text/plain", key);
      btn.classList.add("dragging");
    });

    btn.addEventListener("dragend", () => {
      btn.classList.remove("dragging");
    });
  } else {
    btn.draggable = false;
  }

  return btn;
}

// The returned Date uses UTC getters for the selected zone's wall-clock time.
function getTimeInTimeZone(offset, now = new Date()) {
  if (offset == null || offset === "") {
    return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(),
      now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds()));
  }
  const minutes = Number(offset);
  if (!Number.isInteger(minutes) || minutes < -720 || minutes > 840 || minutes % 15 !== 0) {
    throw new RangeError(`Invalid UTC offset: ${offset}`);
  }
  return new Date(now.getTime() + minutes * 60000);
}
window.getTimeInTimeZone = getTimeInTimeZone;

function getTodayInTimeZone(offset, now = new Date()) {
  const time = getTimeInTimeZone(offset, now);
  return new Date(Date.UTC(time.getUTCFullYear(), time.getUTCMonth(), time.getUTCDate()));
}

function parseCalendarDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date : null;
}

function timeZoneOptions(selected = "") {
  const local = currentLang === "en" ? "local time" : "本地时间";
  let options = `<option value="">${local}</option>`;
  const formatOffset = minutes => {
    const sign = minutes < 0 ? "-" : "+";
    const absolute = Math.abs(minutes);
    return `UTC${sign}${String(Math.floor(absolute / 60)).padStart(2, "0")}:${String(absolute % 60).padStart(2, "0")}`;
  };
  const savedOffset = Number(selected);
  if (selected != null && selected !== "" && Number.isInteger(savedOffset) &&
      savedOffset >= -720 && savedOffset <= 840 && savedOffset % 15 === 0 && savedOffset % 60 !== 0) {
    const saved = currentLang === "en" ? "previously saved" : "之前保存";
    options += `<option value="${savedOffset}" selected disabled>${formatOffset(savedOffset)} (${saved})</option>`;
  }
  for (let minutes = -720; minutes <= 840; minutes += 60) {
    options += `<option value="${minutes}"${String(selected) === String(minutes) ? " selected" : ""}>${formatOffset(minutes)}</option>`;
  }
  return options;
}

function getCycleDates(statementDay, dueDay, offset, today = getTodayInTimeZone(offset)) {
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();

  const thisStatement = new Date(Date.UTC(y, m, statementDay));

  // If today is before this month's statement day,
  // we are still in the previous cycle.
  const baseMonth = today >= thisStatement ? m : m - 1;

  const cycleStart = new Date(Date.UTC(y, baseMonth, statementDay));
  const cycleEnd = new Date(Date.UTC(y, baseMonth + 1, statementDay));

  // Due date must fall between cycleStart and cycleEnd
  let dueDate;
  if (dueDay >= statementDay) {
    // later in the same cycle month
    dueDate = new Date(Date.UTC(y, baseMonth, dueDay));
  } else {
    // early in the next month of the same cycle
    dueDate = new Date(Date.UTC(y, baseMonth + 1, dueDay));
  }

  return { cycleStart, cycleEnd, dueDate };
}

function getPaidKey(cycleStart) {
  return `date:${cycleStart.toISOString().slice(0, 10)}`;
}

function isCyclePaid(repoId, accountType, accountId, cycleStart) {
  const account = settingsMap[repoId].accounts[accountType]
    .find(a => a.id === accountId);

  const key = getPaidKey(cycleStart);
  if (account.paidStatus?.[key] !== undefined) return account.paidStatus[key] === true;
  // Older versions stored local midnight as an ISO date.
  const legacyDate = new Date(cycleStart.getUTCFullYear(), cycleStart.getUTCMonth(), cycleStart.getUTCDate());
  const legacyKey = legacyDate.toISOString().slice(0, 10);
  return account.paidStatus?.[legacyKey] === true;
}

function setCyclePaid(repoId, accountType, accountId, cycleStart, paid) {
  const account = settingsMap[repoId].accounts[accountType]
    .find(a => a.id === accountId);

  const key = getPaidKey(cycleStart);
  if (!account.paidStatus) account.paidStatus = {};
  account.paidStatus[key] = paid;

  // --- Limit to 12 entries ---
  const keys = Object.keys(account.paidStatus);

  if (keys.length > 12) {
    // Sort keys by date (oldest first)
    keys.sort((a, b) => a.replace(/^date:/, "").localeCompare(b.replace(/^date:/, "")));

    // Remove oldest entries until only 12 remain
    const excess = keys.length - 12;
    for (let i = 0; i < excess; i++) {
      delete account.paidStatus[keys[i]];
    }
  }
}

let accountEntryGrouping = { accountKey: null, mode: "month", collapsed: new Set() };

function getAccountEntryGroup(entry, mode, zh) {
  const day = entry.transactionTime.slice(0, 10);
  if (mode === "week") {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    const start = date.toISOString().slice(0, 10);
    date.setUTCDate(date.getUTCDate() + 6);
    const end = date.toISOString().slice(0, 10);
    return { key: start, label: `${start} – ${end}` };
  }
  if (mode === "month") {
    const month = day.slice(0, 7);
    return { key: month, label: zh ? `${month.slice(0, 4)}年${month.slice(5)}月` : month };
  }
  if (mode === "year") {
    const year = day.slice(0, 4);
    return { key: year, label: zh ? `${year}年` : year };
  }
  if (mode === "primary" || mode === "secondary") {
    if (entry.type === "transfer" || entry.type === "balance") {
      return {
        key: entry.type,
        label: entry.type === "transfer" ? (zh ? "转账" : "Transfer") : (zh ? "余额变更" : "Balance set")
      };
    }
    const primary = typeof entry.primaryCategory === "string" ? entry.primaryCategory.trim() : "";
    const secondary = typeof entry.secondaryCategory === "string" ? entry.secondaryCategory.trim() : "";
    const value = mode === "primary" ? primary : secondary;
    if (!value) return { key: "missing", label: zh ? "未分类" : "Uncategorized" };
    const typeLabel = entry.type === "income" ? (zh ? "收入" : "Income") : (zh ? "支出" : "Expense");
    const category = mode === "secondary" && primary ? `${primary} / ${secondary}` : value;
    return { key: JSON.stringify([entry.type, primary, mode === "secondary" ? secondary : ""]), label: `${typeLabel} · ${category}` };
  }
  const value = typeof entry[mode] === "string" ? entry[mode].trim() : "";
  return value
    ? { key: JSON.stringify(value), label: value }
    : { key: "missing", label: zh ? "未分类" : "Uncategorized" };
}

function getAccountEntryGroups(entry, matches, zh) {
  const sides = entry.type === "transfer"
    ? [["fromAccount", "fromCurrency", "fromAccountId"], ["toAccount", "toCurrency", "toAccountId"]]
    : [["account", "currency", "accountId"]];
  const groups = new Map();
  for (const [nameField, currencyField, idField] of sides) {
    const match = matches.get(JSON.stringify([entry.entryId, nameField]));
    const account = match?.status !== "unresolved" ? match?.candidates[0] : null;
    const name = account?.name || entry[nameField];
    const currency = account?.currency || entry[currencyField];
    const identity = account?.id || entry[idField] || [name, currency];
    const key = JSON.stringify([entry.repoId, !!account, identity]);
    if (!groups.has(key)) {
      const accountName = name || (zh ? "未知账户" : "Unknown account");
      const unresolved = account ? "" : (zh ? " · 账户未确认" : " · Unresolved account");
      const repo = householdDocs[entry.repoId]?.name || entry.repoId;
      const label = `${accountName}${currency ? ` (${currency})` : ""}${repo ? ` · ${repo}` : ""}${unresolved}`;
      groups.set(key, { key, label, sides: [] });
    }
    groups.get(key).sides.push(nameField);
  }
  return [...groups.values()];
}

function getAccountGroupTransferFlow(entry, sides) {
  const flows = { inflows: new Map(), outflows: new Map() };
  for (const side of sides) {
    const incoming = side === "toAccount";
    const raw = incoming && !entry.sameCurrency &&
      !(entry.sameCurrency == null && entry.fromCurrency === entry.toCurrency)
      ? entry.toAmount : entry.amount;
    const amount = raw === "" || raw == null ? NaN : Number(raw);
    const currency = incoming ? entry.toCurrency : entry.fromCurrency;
    const amounts = incoming ? flows.inflows : flows.outflows;
    amounts.set(currency, (amounts.get(currency) ?? 0) + amount);
  }
  return flows;
}

function renderAccountDetailContent(repoId, accountType, accountId, tabKey = "all") {
  const t = translations[currentLang];

  const account = settingsMap[repoId].accounts[accountType]
    .find(a => a.id === accountId);

  const mainContent = document.getElementById("account-detail-main");
  mainContent.innerHTML = "";
  const content = document.getElementById("account-detail-content");
  content.innerHTML = "";

  const activity = getAccountActivity(repoId, account, tabKey, { includeFuture: true });
  const zh = currentLang === "zh";
  const selectedAccount = tabKey === "all" ? account : (account["sub-accounts"] || []).find(sub => sub.id === tabKey);
  const currency = selectedAccount?.currency;
  const validCurrency = typeof currency === "string" && /^[A-Z]{3}$/.test(currency);
  const labels = zh
    ? { net: accountType === "creditCards" ? "账户负债" : "账户余额", assets: "流入", liabilities: "流出", calculating: "计算中…", unavailable: "不可用" }
    : { net: accountType === "creditCards" ? "Account debt" : "Account balance", assets: "Inflow", liabilities: "Outflow", calculating: "Calculating…", unavailable: "Unavailable" };
  const summary = document.createElement("div");
  summary.className = "accounts-total";
  const values = {};
  for (const key of ["net", "assets", "liabilities"]) {
    const metric = document.createElement("div");
    metric.className = `accounts-total-metric accounts-total-${key}`;
    const label = document.createElement("span");
    label.textContent = key === "net"
      ? `${labels[key]}${validCurrency ? ` (${currency})` : ""}`
      : labels[key];
    const value = document.createElement("strong");
    value.textContent = labels.calculating;
    metric.append(label, value);
    summary.appendChild(metric);
    values[key] = value;
  }
  const status = document.createElement("div");
  status.className = "accounts-total-status";
  summary.appendChild(status);
  content.appendChild(summary);
  const creditLimit = account.creditLimit;
  const creditThreshold = getCreditAlertThreshold(account);
  const hasCreditLimit = creditLimit != null && creditLimit !== "";
  const validCreditLimit = hasCreditLimit && Number.isFinite(Number(creditLimit)) && Number(creditLimit) >= 0;
  const validCreditCurrency = typeof account.currency === "string" && /^[A-Z]{3}$/.test(account.currency);
  let availableCreditValue = null;
  (async () => {
    const total = validCurrency
      ? await convertCurrencyTotals(activity.totals, currency)
      : { total: 0, missing: [currency || "?"] };
    let credit = null;
    if (accountType === "creditCards" && validCreditLimit && validCreditCurrency) {
      const sharedActivity = tabKey === "all" ? activity : getAccountActivity(repoId, account, "all", { includeFuture: true });
      const sharedTotal = tabKey === "all"
        ? total : await convertCurrencyTotals(sharedActivity.totals, account.currency);
      credit = { invalid: sharedActivity.invalid, ...sharedTotal };
    }
    const flows = validCurrency
      ? await Promise.all([
        convertCurrencyTotals(activity.inflows, currency),
        convertCurrencyTotals(activity.outflows, currency)
      ])
      : [{ total: 0, missing: [currency || "?"] }, { total: 0, missing: [currency || "?"] }];
    return { results: [total, ...flows], credit };
  })()
    .then(({ results, credit }) => {
      if (!summary.isConnected) return;
      const missing = [...new Set(results.flatMap(result => result.missing))];
      ["net", "assets", "liabilities"].forEach((key, index) => {
        values[key].textContent = activity.invalid || results[index].missing.length
          ? labels.unavailable : getFormattedAmount(results[index].total);
      });
      const reasons = [];
      if (activity.invalid) reasons.push(zh
        ? "部分账单账户无法确定或数据无效；同一时间的余额记录需要区分先后。"
        : "Some entries have unresolved accounts or invalid data; balance records at the same time need an ordering.");
      if (missing.length) reasons.push(zh ? `缺少汇率或币种：${missing.join(", ")}` : `Missing rates or currencies: ${missing.join(", ")}`);
      if (availableCreditValue) {
        if (!creditThreshold.valid) reasons.push(zh ? "可用额度提醒额无效" : "Invalid available credit alert threshold");
        if (!hasCreditLimit) {
          availableCreditValue.textContent = zh ? "未设置" : "Not set";
        } else if (!validCreditLimit || !validCreditCurrency || credit.invalid || credit.missing.length) {
          availableCreditValue.textContent = labels.unavailable;
          if (!validCreditLimit) reasons.push(zh ? "信用额度无效" : "Invalid credit limit");
          if (!validCreditCurrency) reasons.push(zh ? "主账户币种无效" : "Invalid parent account currency");
          if (credit?.invalid && !activity.invalid) reasons.push(zh ? "主账户负债无法确定" : "Parent account debt is unavailable");
          const creditMissing = credit?.missing.filter(code => !missing.includes(code)) || [];
          if (creditMissing.length) reasons.push(zh ? `缺少汇率或币种：${creditMissing.join(", ")}` : `Missing rates or currencies: ${creditMissing.join(", ")}`);
        } else {
          const available = Number(creditLimit) - credit.total;
          availableCreditValue.innerHTML = renderCurrencyAmount(available, account.currency);
          availableCreditValue.parentElement.classList.toggle("credit-alert-low", creditThreshold.valid && creditThreshold.enabled && available < creditThreshold.value);
        }
      }
      status.textContent = reasons.join("；");
    }).catch(error => {
      console.error("Failed to calculate account detail totals", error);
      if (!summary.isConnected) return;
      for (const value of Object.values(values)) value.textContent = labels.unavailable;
      if (availableCreditValue) availableCreditValue.textContent = labels.unavailable;
      status.textContent = zh ? "汇总计算失败" : "Failed to calculate totals";
    });

  // --- CREDIT CARD SPECIAL SECTION ---
  if (accountType === "creditCards") {
    const wrapper = document.createElement("div");
    wrapper.className = "account-detail-summary";
    mainContent.appendChild(wrapper);
    const icon = document.createElement("span");
    icon.innerHTML = account.icon ?? "";
    applyIconAccent(wrapper, icon);
    const today = getTodayInTimeZone(account.timeZoneOffset);

    const statementDay = account.statementDate;
    const dueDay = account.dueDate;

    // Only calculate if both dates exist
    const canCalculate = statementDay && dueDay;

    let cycleStart, cycleEnd, dueDate;
    let currentMonth, nextMonth;
    let paid = false;

    // --- DEFAULT VALUES (used when dates missing) ---
    let statementProgress = 0;
    let statementText = "-";

    let dueProgress = 0;
    let dueText = "-";
    let isOverdue = false;
    let redness = 0;

    if (canCalculate) {
      // --- REAL CALCULATIONS ---
      ({ cycleStart, cycleEnd, dueDate } = getCycleDates(statementDay, dueDay, account.timeZoneOffset, today));

      const currentMonthIndex = cycleStart.getUTCMonth();
      const nextMonthIndex = cycleEnd.getUTCMonth();

      if (currentLang === "en") {
        currentMonth = monthNames.en[currentMonthIndex];
        nextMonth = monthNames.en[nextMonthIndex];
      } else {
        currentMonth = currentMonthIndex + 1;
        nextMonth = nextMonthIndex + 1;
      }

      paid = isCyclePaid(repoId, accountType, accountId, cycleStart);

      // --- STATEMENT PROGRESS ---
      const total = (cycleEnd - cycleStart) / 86400000;
      const passed = (today - cycleStart) / 86400000;
      statementProgress = Math.max(0, Math.min(passed / total, 1));

      const daysToCycleEnd = (cycleEnd - today) / 86400000;
      statementText = t.statementDistance(nextMonth, daysToCycleEnd);

      // --- DUE PROGRESS ---
      if (!paid) {
        if (today <= dueDate) {
          const total = (dueDate - cycleStart) / 86400000;
          const passed = (today - cycleStart) / 86400000;
          dueProgress = total > 0 ? Math.max(0, Math.min(passed / total, 1)) : 1;

          const daysToDue = (dueDate - today) / 86400000;
          dueText = t.dueDistance(currentMonth, daysToDue);

          redness = Math.max(0, Math.min((15 - daysToDue) / 15, 1));
        } else {
          isOverdue = today > dueDate;

          const daysPastDue = (today - dueDate) / 86400000;
          dueProgress = 1;
          dueText = t.overdue(currentMonth, daysPastDue);
          redness = 1;
        }
      } else {
        dueProgress = 0;
        dueText = t.paid(currentMonth);
        redness = 0;
      }
    }

    // --- CREDIT LIMIT (always shown) ---
    const formattedCreditLimit = validCreditLimit && validCreditCurrency
      ? renderCurrencyAmount(creditLimit, account.currency)
      : hasCreditLimit ? labels.unavailable : "-";

    // --- RENDER SECTION (always rendered) ---
    const ccSection = document.createElement("div");
    ccSection.className = "cc-rows";

    ccSection.innerHTML = `
      <!-- Row 1: Statement Date -->
      <div class="cc-row">
        <div class="cc-left">
          <span class="cc-label">${t.statementLabel}</span>
          <span class="cc-value">${statementDay ?? "-"}</span>
        </div>

        <div class="cc-right">
          <div class="cc-right-text">${statementText}</div>
          <div class="cc-progress-bar">
            <div class="cc-progress-fill"
              style="width: ${statementProgress * 100}%; --redness: 0"></div>
          </div>
        </div>
      </div>

      <!-- Row 2: Due Date -->
      <div class="cc-row">
        <div class="cc-left">
          <span class="cc-label">${t.dueLabel}</span>
          <span class="cc-value">${dueDay ?? "-"}</span>
        </div>

        <div class="cc-right">
          <div class="cc-right-text ${dueText.includes("逾期") || dueText.includes("overdue") ? "cc-text-overdue" : ""}">
            ${dueText}
          </div>
          <div class="cc-progress-bar">
            <div class="cc-progress-fill ${isOverdue ? "overdue" : ""}"
              style="width: ${dueProgress * 100}%; --redness: ${redness}"></div>
          </div>
        </div>
      </div>

      <!-- Row 3: Credit Limit -->
      <div class="cc-row cc-credit-row">
        <div class="cc-left">
          <span class="cc-label">${t.creditLimitLabel}</span>
          <span class="cc-value">${formattedCreditLimit ?? "-"}</span>
        </div>

        <div class="cc-right">
          <div class="cc-right-text">
            ${zh ? "可用额度" : "Available credit"} <span class="cc-available-value">${labels.calculating}</span>
          </div>
        </div>
      </div>

      ${canCalculate ? `
        <label class="cc-paid">
          <input type="checkbox" id="cc-paid-checkbox" ${paid ? "checked" : ""}>
          ${t.paidCheckbox}
        </label>
      ` : ""}
    `;

    wrapper.appendChild(ccSection);
    availableCreditValue = ccSection.querySelector(".cc-available-value");

    // Checkbox handler (only if dates exist)
    if (canCalculate) {
      const checkbox = document.getElementById("cc-paid-checkbox");
      checkbox.onchange = async () => {
        const currentCycle = getCycleDates(account.statementDate, account.dueDate, account.timeZoneOffset).cycleStart;
        if (getPaidKey(currentCycle) !== getPaidKey(cycleStart)) {
          renderAccountDetailContent(repoId, accountType, accountId, tabKey);
          showStatusMessage(currentLang === "zh" ? "账期已更换，请确认当前账期后重新操作。" : "The billing cycle has changed. Please check the current cycle and try again.", "error");
          return;
        }
        setCyclePaid(repoId, accountType, accountId, cycleStart, checkbox.checked);

        settingsMap[repoId].updatedAt = nextSyncTimestamp(settingsMap[repoId].updatedAt ?? 0);
        await saveLocalJsonData("ledger-settings.json", settingsMap);
        queueSyncChange({ repoId }, `更新信用卡还款状态：${account.name}`, `Updated credit card payment status: ${account.name}`);

        renderAccountDetailContent(repoId, accountType, accountId, tabKey);
        loadAccounts(repoId);
      };
    }
  }

  const accountKey = JSON.stringify([repoId, accountType, accountId]);
  if (accountEntryGrouping.accountKey !== accountKey) {
    accountEntryGrouping = { accountKey, mode: "month", collapsed: new Set() };
  }
  renderGroupedEntryList({
    container: content,
    entries: [...activity.entries].reverse(),
    getEntryFlow: (entry, group) => group?.sides && entry.type === "transfer"
      ? getAccountGroupTransferFlow(entry, group.sides)
      : activity.entryFlows.get(entry.entryId),
    invalid: activity.invalid,
    currency,
    state: accountEntryGrouping,
    prepareEntry: (block, entry) => {
      const amount = block.querySelector(".fe-entry-amount-right");
      if (!amount) return;
      amount.innerHTML = entry.type === "transfer"
        ? `${renderCurrencyAmount(entry.amount, entry.fromCurrency)} → ${renderCurrencyAmount(entry.sameCurrency || (entry.sameCurrency == null && entry.fromCurrency === entry.toCurrency) ? entry.amount : entry.toAmount, entry.toCurrency)}`
        : renderCurrencyAmount(entry.amount, entry.currency);
    }
  });
}

function renderGroupedEntryList({ container, entries: allEntries, getEntryFlow, invalid, currency, state, prepareEntry, showGrouping = true }) {
  const zh = currentLang === "zh";
  const validCurrency = typeof currency === "string" && /^[A-Z]{3}$/.test(currency);
  const labels = zh
    ? { calculating: "计算中…", unavailable: "不可用" }
    : { calculating: "Calculating…", unavailable: "Unavailable" };
  const groupOptions = [
    { label: zh ? "时间" : "Time", options: zh ? [["week", "周"], ["month", "月"], ["year", "年"]] : [["week", "Week"], ["month", "Month"], ["year", "Year"]] },
    { label: zh ? "交易类别" : "Category", options: zh ? [["primary", "大类"], ["secondary", "小类"]] : [["primary", "Category"], ["secondary", "Subcategory"]] },
    { label: zh ? "账户" : "Account", mode: "account" },
    { label: zh ? "对象" : "Subject", mode: "subject" },
    { label: zh ? "项目" : "Project", mode: "collection" }
  ];
  const scroll = container.closest(".scroll");
  const page = scroll.parentElement;
  page.querySelector(":scope > .account-entries-grouping")?.remove();
  if (showGrouping) {
    const grouping = document.createElement("div");
    grouping.className = "account-entries-grouping";
    grouping.setAttribute("role", "group");
    grouping.setAttribute("aria-label", zh ? "账单分组方式" : "Group entries by");
    const mainRow = document.createElement("div");
    mainRow.className = "account-entries-grouping-main";
    const subRow = document.createElement("div");
    subRow.className = "account-entries-grouping-sub";
    subRow.hidden = true;
    let expanded = null;
    const updateButtons = () => {
      for (const button of mainRow.querySelectorAll("button")) {
        const option = groupOptions[Number(button.dataset.index)];
        const active = option.mode === state.mode || option.options?.some(([mode]) => mode === state.mode);
        button.setAttribute("aria-pressed", String(!!active));
        if (option.options) button.setAttribute("aria-expanded", String(expanded === option));
      }
    };
    const selectMode = value => {
      const changed = state.mode !== value;
      state.mode = value;
      expanded = null;
      subRow.hidden = true;
      subRow.replaceChildren();
      updateButtons();
      if (changed) renderEntries();
    };
    groupOptions.forEach((option, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = option.label;
      button.dataset.index = index;
      if (option.mode) button.dataset.mode = option.mode;
      button.addEventListener("click", () => {
        if (!option.options) {
          selectMode(option.mode);
          return;
        }
        expanded = expanded === option ? null : option;
        subRow.replaceChildren();
        subRow.hidden = !expanded;
        if (expanded) {
          for (const [value, label] of expanded.options) {
            const subButton = document.createElement("button");
            subButton.type = "button";
            subButton.textContent = label;
            subButton.dataset.mode = value;
            subButton.setAttribute("aria-pressed", String(state.mode === value));
            subButton.addEventListener("click", () => selectMode(value));
            subRow.appendChild(subButton);
          }
        }
        updateButtons();
      });
      mainRow.appendChild(button);
    });
    updateButtons();
    grouping.append(subRow, mainRow);
    page.appendChild(grouping);
  }
  const entriesContainer = document.createElement("div");
  entriesContainer.className = "account-entries";
  container.appendChild(entriesContainer);

  let entriesRenderVersion = 0;
  function renderEntries() {
    const renderVersion = ++entriesRenderVersion;
    const sortByNet = ["primary", "secondary", "account", "subject", "collection"].includes(state.mode);
    const groupResults = [];
    entriesContainer.replaceChildren();
    if (invalid) {
      const warning = document.createElement("p");
      warning.textContent = zh
        ? "待处理的账户归属可能导致账单列表不完整。"
        : "Unresolved account matches may make this list incomplete.";
      entriesContainer.appendChild(warning);
    }
    const groups = new Map();
    const accountMatches = new Map();
    if (state.mode === "account") {
      for (const repoId of new Set(allEntries.map(entry => entry.repoId))) {
        if (!settingsMap[repoId]?.accounts) continue;
        const matches = new Map();
        for (const match of getAccountMatches(repoId)) {
          matches.set(JSON.stringify([match.entryId, match.side]), match);
        }
        accountMatches.set(repoId, matches);
      }
    }
    for (const entry of allEntries) {
      const day = entry.transactionTime?.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(entry.transactionTime || "") ||
          Number.isNaN(new Date(`${day}T00:00:00Z`).getTime())) {
        const error = document.createElement("p");
        error.textContent = `${zh ? "账单时间无效" : "Invalid entry time"}: ${entry.entryId}`;
        entriesContainer.appendChild(error);
        continue;
      }
      const groupInfos = state.mode === "account"
        ? getAccountEntryGroups(entry, accountMatches.get(entry.repoId) || new Map(), zh)
        : [getAccountEntryGroup(entry, state.mode, zh)];
      for (const groupInfo of groupInfos) {
        if (!groups.has(groupInfo.key)) groups.set(groupInfo.key, { label: groupInfo.label, entries: [] });
        groups.get(groupInfo.key).entries.push({ entry, groupInfo });
      }
    }
    if (!allEntries.length) {
      const empty = document.createElement("p");
      empty.textContent = invalid
        ? (zh ? "没有可确认归属的账单" : "No entries with a confirmed match")
        : (zh ? "暂无账单" : "No entries");
      entriesContainer.appendChild(empty);
    }
    for (const [groupKey, { label, entries: members }] of groups) {
      const entries = members.map(member => member.entry);
      const section = document.createElement("details");
      section.className = "account-entry-group";
      const collapseKey = JSON.stringify([state.mode, groupKey]);
      const collapsed = state.collapsed;
      section.open = !collapsed.has(collapseKey);
      section.addEventListener("toggle", () => {
        if (!section.isConnected) return;
        if (section.open) collapsed.delete(collapseKey);
        else collapsed.add(collapseKey);
      });
      const groupHeading = document.createElement("summary");
      groupHeading.className = "account-entry-group-heading";
      const headingContent = document.createElement("div");
      headingContent.className = "account-entry-group-content";
      const groupTitle = document.createElement("div");
      groupTitle.className = "account-entry-group-title";
      const groupName = document.createElement("span");
      groupName.textContent = label;
      groupTitle.appendChild(groupName);
      const groupTotals = document.createElement("div");
      groupTotals.className = "account-entry-group-totals";
      const flowTotals = document.createElement("div");
      flowTotals.className = "account-entry-group-flows";
      const totalValues = {};
      for (const [key, text] of [["net", zh ? "结余" : "Net"], ["inflows", zh ? "流入" : "Inflow"], ["outflows", zh ? "流出" : "Outflow"]]) {
        const metric = document.createElement("div");
        metric.className = `account-entry-group-${key}`;
        const name = document.createElement("span");
        name.textContent = text;
        const value = document.createElement("strong");
        value.textContent = labels.calculating;
        metric.append(name, value);
        (key === "net" ? groupTotals : flowTotals).appendChild(metric);
        totalValues[key] = value;
      }
      groupTotals.appendChild(flowTotals);
      const groupStatus = document.createElement("div");
      groupStatus.className = "account-entry-group-status";
      headingContent.append(groupTitle, groupTotals, groupStatus);
      groupHeading.appendChild(headingContent);
      section.appendChild(groupHeading);
      const flows = { inflows: new Map(), outflows: new Map() };
      for (const { entry, groupInfo } of members) {
        const entryFlow = getEntryFlow(entry, groupInfo);
        if (!entryFlow) continue;
        for (const key of ["inflows", "outflows"]) {
          for (const [code, amount] of entryFlow[key]) {
            flows[key].set(code, (flows[key].get(code) ?? 0) + amount);
          }
        }
      }
      const groupResult = (async () => {
        if (invalid || !validCurrency) {
          return { error: zh ? "账户流水或币种不可用" : "Account flows or currency unavailable" };
        }
        if ([...flows.inflows.values(), ...flows.outflows.values()].some(value => !Number.isFinite(value))) {
          return { error: zh ? "分类汇总金额无效" : "Invalid group totals" };
        }
        const [inflows, outflows] = await Promise.all([
          convertCurrencyTotals(flows.inflows, currency),
          convertCurrencyTotals(flows.outflows, currency)
        ]);
        const missing = [...new Set([...inflows.missing, ...outflows.missing])];
        if (missing.length) {
          return { error: zh ? `缺少汇率或币种：${missing.join(", ")}` : `Missing rates or currencies: ${missing.join(", ")}` };
        }
        if (!Number.isFinite(inflows.total) || !Number.isFinite(outflows.total) ||
            !Number.isFinite(inflows.total - outflows.total)) {
          return { error: zh ? "分类汇总金额无效" : "Invalid group totals" };
        }
        return { inflows: inflows.total, outflows: outflows.total };
      })().then(result => {
        if (!section.isConnected) return { section, net: null };
        if (result.error) {
          for (const value of Object.values(totalValues)) value.textContent = labels.unavailable;
          groupStatus.textContent = result.error;
          return { section, net: null };
        }
        totalValues.net.innerHTML = renderCurrencyAmount(result.inflows - result.outflows, currency);
        totalValues.inflows.textContent = getFormattedAmount(result.inflows);
        totalValues.outflows.textContent = getFormattedAmount(result.outflows);
        return { section, net: result.inflows - result.outflows };
      }).catch(error => {
        console.error("Failed to calculate account entry group totals", error);
        if (section.isConnected) {
          for (const value of Object.values(totalValues)) value.textContent = labels.unavailable;
          groupStatus.textContent = zh ? "分类汇总计算失败" : "Failed to calculate group totals";
        }
        return { section, net: null };
      });
      groupResults.push(groupResult);
      const days = new Map();
      for (const entry of entries) {
        const day = entry.transactionTime.slice(0, 10);
        if (!days.has(day)) days.set(day, []);
        days.get(day).push(entry);
      }
      const groupEntries = document.createElement("div");
      groupEntries.className = "account-entry-group-entries";
      for (const [day, dayEntries] of days) {
        const group = document.createElement("div");
        group.innerHTML = renderEntryGroup(day, dayEntries);
        if (prepareEntry) {
          const blocks = [...group.querySelectorAll(".fe-entry-block")];
          for (const entry of dayEntries) {
            const block = blocks.find(el => el.dataset.entryId === String(entry.entryId) && el.dataset.repoId === String(entry.repoId));
            if (block) prepareEntry(block, entry);
          }
        }
        groupEntries.appendChild(group);
      }
      section.appendChild(groupEntries);
      entriesContainer.appendChild(section);
    }
    if (sortByNet) {
      Promise.all(groupResults).then(results => {
        if (renderVersion !== entriesRenderVersion || !entriesContainer.isConnected) return;
        const sorted = results.slice().sort((a, b) => {
          if (a.net === null) return b.net === null ? 0 : 1;
          if (b.net === null) return -1;
          return b.net - a.net;
        });
        if (sorted.every((item, index) => item.section === results[index].section)) return;
        const focused = document.activeElement;
        const restoreFocus = focused && entriesContainer.contains(focused);
        for (const item of sorted) entriesContainer.appendChild(item.section);
        if (restoreFocus) focused.focus({ preventScroll: true });
      });
    }
  }
  renderEntries();
}

function getDragAfterElement(container, x) {
  const els = [...container.querySelectorAll(".account-tab-btn:not(.dragging)")];

  return els.reduce((closest, child) => {
    const box = child.getBoundingClientRect();
    const offset = x - (box.left + box.width / 2);
    if (offset < 0 && offset > closest.offset) {
      return { offset, element: child };
    } else {
      return closest;
    }
  }, { offset: Number.NEGATIVE_INFINITY }).element;
}

function renderAccountEditPage(repoId, accountType, accountId) {
  const account = settingsMap[repoId].accounts[accountType]
    .find(a => a.id === accountId);

  account._pendingSubOrder = null; // this temporary variable will store drag order

  const container = document.getElementById("account-edit-content");
  container.innerHTML = "";

  const wrapper = document.createElement("div");
  wrapper.className = "account-edit-wrapper";

  // ───────────────────────────────────────────────
  // TAB BUTTONS
  // ───────────────────────────────────────────────
  const tabRow = document.createElement("div");
  tabRow.className = "account-detail-tabs";
  tabRow.id = "account-edit-tabs";
  wrapper.appendChild(tabRow);
  container.appendChild(wrapper);

  renderAccountTabs(repoId, accountType, account.id, "account-edit-tabs", {
    mode: "edit",
    onTabClick: (key) => activateTab(key)
  });

  const addSubButton = document.createElement("button");
  addSubButton.type = "button";
  addSubButton.className = "account-edit-add-sub";
  addSubButton.textContent = currentLang === "zh" ? "+ 新增子账户" : "+ Add sub-account";
  wrapper.appendChild(addSubButton);

  tabRow.addEventListener("dragover", (e) => {
    e.preventDefault();
    const dragging = tabRow.querySelector(".dragging");
    if (!dragging) return;

    const after = getDragAfterElement(tabRow, e.clientX);

    // Prevent dragging before MAIN
    const first = tabRow.querySelector('[data-tab="main"]');

    if (after === first) {
      tabRow.insertBefore(dragging, first.nextSibling);
    } else if (after == null) {
      tabRow.appendChild(dragging);
    } else {
      tabRow.insertBefore(dragging, after);
    }
  });

  tabRow.addEventListener("dragend", () => {
    const newOrder = [...tabRow.querySelectorAll(".account-tab-btn")]
      .map(btn => btn.dataset.tab)
      .filter(key => key !== "main"); // ignore main

    // ["sub-2", "sub-0", "sub-1"] → [2, 0, 1]
    const orderIndexes = newOrder.map(key => Number(key.replace("sub-", "")));

    account._pendingSubOrder = orderIndexes;
  });

  // ───────────────────────────────────────────────
  // MAIN ACCOUNT PANEL
  // ───────────────────────────────────────────────
  const mainPanel = document.createElement("div");
  mainPanel.className = "edit-panel";
  mainPanel.dataset.tab = "main";

  // ROW 1 — NAME
  const row1 = document.createElement("div");
  row1.classList.add("account-inline-row");

  const nameLabel = document.createElement("label");
  nameLabel.textContent = "账户名";
  row1.appendChild(nameLabel);

  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.name = "name";
  nameInput.value = account.name || "";
  row1.appendChild(nameInput);

  mainPanel.appendChild(row1);

  // ROW 2 — ICON + CURRENCY
  const row2 = document.createElement("div");
  row2.classList.add("account-inline-row");

  const iconLabel = document.createElement("label");
  iconLabel.textContent = "图标";
  row2.appendChild(iconLabel);

  const iconBtn = document.createElement("button");
  iconBtn.classList.add("icon");
  iconBtn.innerHTML = account.icon || "Icon";
  row2.appendChild(iconBtn);

  const hiddenIcon = document.createElement("input");
  hiddenIcon.type = "hidden";
  hiddenIcon.name = "icon";
  hiddenIcon.value = account.icon || "";
  row2.appendChild(hiddenIcon);

  iconBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const picker = showIconPicker(iconBtn, hiddenIcon);
    row2.insertAdjacentElement("afterend", picker);
  });

  const currencyLabel = document.createElement("label");
  currencyLabel.textContent = "币种";
  row2.appendChild(currencyLabel);

  const currencySelect = document.createElement("select");
  currencySelect.name = "currency";
  currencySelect.classList.add("currency-select");

  supportedCurrencies.forEach(cur => {
    const opt = document.createElement("option");
    opt.value = cur;
    opt.textContent = formatCurrencyLabel(cur);
    if (cur === account.currency) opt.selected = true;
    currencySelect.appendChild(opt);
  });

  row2.appendChild(currencySelect);
  mainPanel.appendChild(row2);

  // ROW 3 — CREDIT CARD FIELDS
  if (accountType === "creditCards") {
    const row3 = document.createElement("div");
    row3.classList.add("account-inline-row");

    const label1 = document.createElement("label");
    label1.textContent = "账单日";
    row3.appendChild(label1);

    const statement = document.createElement("select");
    statement.name = "statementDate";
    statement.add(new Option("", ""));

    for (let d = 1; d <= 31; d++) {
      const opt = document.createElement("option");
      opt.value = d;
      opt.textContent = d;
      if (Number(account.statementDate) === d) opt.selected = true;
      statement.appendChild(opt);
    }

    row3.appendChild(statement);

    const label2 = document.createElement("label");
    label2.textContent = "还款日";
    row3.appendChild(label2);

    const due = document.createElement("select");
    due.name = "dueDate";
    due.add(new Option("", ""));

    for (let d = 1; d <= 31; d++) {
      const opt = document.createElement("option");
      opt.value = d;
      opt.textContent = d;
      if (Number(account.dueDate) === d) opt.selected = true;
      due.appendChild(opt);
    }

    row3.appendChild(due);
    mainPanel.appendChild(row3);

    const timeZoneRow = document.createElement("div");
    const timeZoneSelect = document.createElement("select");
    timeZoneSelect.name = "timeZoneOffset";
    timeZoneSelect.innerHTML = timeZoneOptions(account.timeZoneOffset);
    timeZoneRow.appendChild(timeZoneSelect);
    mainPanel.appendChild(timeZoneRow);

    // ROW 4 — CREDIT LIMIT
    const row4 = document.createElement("div");
    row4.classList.add("account-inline-row");

    const label3 = document.createElement("label");
    label3.textContent = "信用额度";
    row4.appendChild(label3);

    const limit = document.createElement("input");
    limit.type = "text";
    limit.name = "creditLimit";
    limit.inputMode = "decimal";

    if (account.creditLimit != null) {
      limit.value = getFormattedAmount(account.creditLimit);
    } else {
      limit.value = "";
    }

    setupAccountAmountInput(limit);

    row4.appendChild(limit);
    mainPanel.appendChild(row4);

    const alertRow = document.createElement("div");
    alertRow.classList.add("account-inline-row");
    const alertLabel = document.createElement("label");
    alertLabel.htmlFor = "edit-credit-alert-threshold";
    alertLabel.textContent = currentLang === "zh" ? "可用额度提醒额" : "Available credit alert";
    const alertInput = document.createElement("input");
    alertInput.id = "edit-credit-alert-threshold";
    alertInput.type = "text";
    alertInput.inputMode = "decimal";
    alertInput.name = "creditAlertThreshold";
    alertInput.placeholder = currentLang === "zh" ? "留空不提醒" : "Leave blank to disable";
    if (account.creditAlertThreshold != null && account.creditAlertThreshold !== "") {
      alertInput.value = String(account.creditAlertThreshold);
      if (Number.isFinite(Number(alertInput.value))) alertInput.value = getFormattedAmount(Number(alertInput.value));
    }
    setupAccountAmountInput(alertInput);
    alertRow.append(alertLabel, alertInput);
    mainPanel.appendChild(alertRow);
  }

  // STORED VALUE CARD FIELDS
  if (accountType === "storedValueCards") {
    const row3 = document.createElement("div");
    row3.classList.add("account-inline-row");

    const label1 = document.createElement("label");
    label1.textContent = "卡号";
    row3.appendChild(label1);

    const cardNum = document.createElement("input");
    cardNum.type = "text";
    cardNum.name = "cardNumber";
    cardNum.value = account.cardNumber ?? "";
    row3.appendChild(cardNum);

    const label2 = document.createElement("label");
    label2.textContent = "密码";
    row3.appendChild(label2);

    const pin = document.createElement("input");
    pin.type = "text";
    pin.name = "pin";
    pin.value = account.pin ?? "";
    row3.appendChild(pin);

    mainPanel.appendChild(row3);
  }

  // EXCLUDE
  const rowExclude = document.createElement("div");
  rowExclude.classList.add("account-inline-row");

  const excludeLabel = document.createElement("label");
  excludeLabel.classList.add("checkbox-inline");

  const excludeInput = document.createElement("input");
  excludeInput.type = "checkbox";
  excludeInput.name = "exclude";
  excludeInput.checked = !!account.exclude;

  excludeLabel.appendChild(excludeInput);
  excludeLabel.append(currentLang === "zh" ? " 不计入汇总" : " Exclude from totals");

  rowExclude.appendChild(excludeLabel);
  mainPanel.appendChild(rowExclude);

  // NOTES
  mainPanel.appendChild(createTextareaRow("备注", "notes", account.notes));

  wrapper.appendChild(mainPanel);

  // ───────────────────────────────────────────────
  // SUB‑ACCOUNT PANELS
  // ───────────────────────────────────────────────
  const subs = account["sub-accounts"] ?? [];
  if (subs.length > 0) {
    subs.forEach((sub, index) => {
      const panel = document.createElement("div");
      panel.className = "edit-panel";
      panel.dataset.tab = `sub-${index}`;

      // NAME
      const srow1 = document.createElement("div");
      srow1.classList.add("account-inline-row");

      const slbl = document.createElement("label");
      slbl.textContent = "账户名";
      srow1.appendChild(slbl);

      const sNameInput = document.createElement("input");
      sNameInput.type = "text";
      sNameInput.name = `sub-${index}-name`;
      sNameInput.value = sub.name || "";
      srow1.appendChild(sNameInput);

      panel.appendChild(srow1);

      // ICON + CURRENCY
      const srow2 = document.createElement("div");
      srow2.classList.add("account-inline-row");

      const siconLabel = document.createElement("label");
      siconLabel.textContent = "图标";
      srow2.appendChild(siconLabel);

      const sIconBtn = document.createElement("button");
      sIconBtn.classList.add("icon");
      sIconBtn.innerHTML = sub.icon || "Icon";
      srow2.appendChild(sIconBtn);

      const sHiddenIcon = document.createElement("input");
      sHiddenIcon.type = "hidden";
      sHiddenIcon.name = `sub-${index}-icon`;
      sHiddenIcon.value = sub.icon || "";
      srow2.appendChild(sHiddenIcon);

      sIconBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const picker = showIconPicker(sIconBtn, sHiddenIcon);
        srow2.insertAdjacentElement("afterend", picker);
      });

      const sCurrencyLabel = document.createElement("label");
      sCurrencyLabel.textContent = "币种";
      srow2.appendChild(sCurrencyLabel);

      const sCurrency = document.createElement("select");
      sCurrency.name = `sub-${index}-currency`;
      sCurrency.classList.add("currency-select");

      supportedCurrencies.forEach(cur => {
        const opt = document.createElement("option");
        opt.value = cur;
        opt.textContent = formatCurrencyLabel(cur);
        if (cur === sub.currency) opt.selected = true;
        sCurrency.appendChild(opt);
      });

      srow2.appendChild(sCurrency);
      panel.appendChild(srow2);

      // EXCLUDE
      const srowExclude = document.createElement("div");
      srowExclude.classList.add("account-inline-row");

      const sExcludeLabel = document.createElement("label");
      sExcludeLabel.classList.add("checkbox-inline");

      const sExcludeInput = document.createElement("input");
      sExcludeInput.type = "checkbox";
      sExcludeInput.name = `sub-${index}-exclude`;
      sExcludeInput.checked = !!sub.exclude;

      sExcludeLabel.appendChild(sExcludeInput);
      sExcludeLabel.append(currentLang === "zh" ? " 不计入汇总" : " Exclude from totals");

      srowExclude.appendChild(sExcludeLabel);
      panel.appendChild(srowExclude);

      // NOTES
      panel.appendChild(createTextareaRow("备注", `sub-${index}-notes`, sub.notes));

      wrapper.appendChild(panel);
    });
  }

  let deletingAccount = false;
  wrapper.querySelectorAll(".edit-panel").forEach(panel => {
    const zh = currentLang === "zh";
    const rows = [...panel.children];
    const basic = document.createElement("div");
    basic.className = "account-add-panel";
    const makeField = (control, text, notes = false) => {
      const field = document.createElement("label");
      field.className = `account-add-field${notes ? " account-add-notes" : ""}`;
      const label = document.createElement("span");
      label.className = "field-label";
      label.textContent = text;
      control.classList.add("field-input");
      field.append(label, control);
      return field;
    };
    const name = rows[0].querySelector('input[type="text"]');
    basic.appendChild(makeField(name, zh ? "名称" : "Name"));

    const pair = rows[1];
    const icon = pair.querySelector("button");
    const iconValue = pair.querySelector('input[type="hidden"]');
    const currency = pair.querySelector("select");
    pair.className = "account-add-pair";
    pair.replaceChildren();
    const iconField = document.createElement("div");
    iconField.className = "account-add-field";
    const iconLabel = document.createElement("span");
    iconLabel.className = "field-label";
    iconLabel.textContent = zh ? "图标" : "Icon";
    icon.type = "button";
    icon.className = "field-input account-add-icon";
    icon.setAttribute("aria-label", zh ? "选择图标" : "Choose icon");
    if (!iconValue.value) icon.textContent = zh ? "选择图标" : "Choose an icon";
    iconField.append(iconLabel, icon, iconValue);
    pair.append(iconField, makeField(currency, zh ? "货币" : "Currency"));
    basic.appendChild(pair);
    const notes = panel.querySelector('textarea[data-key]');
    basic.appendChild(makeField(notes, zh ? "备注" : "Notes", true));
    notes.rows = 2;

    const special = document.createElement("div");
    special.className = "account-add-panel";
    if (panel.dataset.tab === "main" && accountType === "creditCards") {
      const dates = document.createElement("div");
      dates.className = "account-add-pair";
      dates.append(
        makeField(panel.querySelector('select[name="statementDate"]'), zh ? "账单日" : "Statement Date"),
        makeField(panel.querySelector('select[name="dueDate"]'), zh ? "还款日" : "Due Date")
      );
      special.append(
        dates,
        makeField(panel.querySelector('select[name="timeZoneOffset"]'), zh ? "时区" : "Time zone"),
        makeField(panel.querySelector('input[name="creditLimit"]'), zh ? "信用额度" : "Credit Limit"),
        createCreditAlertField(panel.querySelector('input[name="creditAlertThreshold"]'))
      );
    } else if (panel.dataset.tab === "main" && accountType === "storedValueCards") {
      special.append(
        makeField(panel.querySelector('input[name="cardNumber"]'), zh ? "卡号" : "Card Number"),
        makeField(panel.querySelector('input[name="pin"]'), zh ? "密码" : "PIN")
      );
    }

    const exclude = panel.querySelector('input[type="checkbox"]');
    const excludeField = document.createElement("label");
    excludeField.className = "account-add-panel account-add-exclude";
    const excludeLabel = document.createElement("span");
    excludeLabel.className = "field-label";
    excludeLabel.textContent = zh ? "不计入汇总" : "Exclude from totals";
    exclude.classList.add("field-checkbox");
    excludeField.append(excludeLabel, exclude);
    panel.replaceChildren(basic);
    if (special.children.length) panel.appendChild(special);
    panel.appendChild(excludeField);
  });

  // ───────────────────────────────────────────────
  // TAB SWITCHING
  // ───────────────────────────────────────────────
  function activateTab(key) {
    wrapper.querySelectorAll(".edit-panel").forEach(p => {
      p.style.display = (p.dataset.tab === key) ? "block" : "none";
    });

    wrapper.querySelectorAll(".account-tab-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.tab === key);
    });
  }

  activateTab("main");

  wrapper.querySelectorAll(".account-tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      activateTab(btn.dataset.tab);
    });
  });

  const getDraftState = () => JSON.stringify({
    fields: [...wrapper.querySelectorAll("input, select, textarea")].map(field =>
      field.type === "checkbox" ? field.checked : field.value
    ),
    order: [...tabRow.querySelectorAll(".account-tab-btn")].map(button => button.dataset.tab)
  });
  const initialDraft = getDraftState();
  addSubButton.addEventListener("click", () => {
    try {
      assertAccountCanHaveChildren(repoId, account);
    } catch (error) {
      showStatusMessage(error.message, "error", 8000);
      return;
    }
    if (getDraftState() !== initialDraft && !confirm(currentLang === "zh"
      ? "尚未保存的账户修改将丢失。确定继续新增子账户吗？"
      : "Unsaved account changes will be lost. Continue adding a sub-account?")) return;
    showPage("account-add", currentLang === "zh" ? "新增子账户" : "Add Sub-Account", {
      activeRepoId: repoId, mode: "sub", accountType, accountId
    });
  });

  wrapper.querySelectorAll(".edit-panel").forEach(panel => {
    const subIndex = panel.dataset.tab === "main" ? null : Number(panel.dataset.tab.slice(4));
    if (subIndex !== null) {
      const makePrimary = document.createElement("button");
      makePrimary.type = "button";
      makePrimary.className = "account-promote-sub";
      makePrimary.textContent = currentLang === "zh" ? "独立为主账户" : "Make primary account";
      panel.appendChild(makePrimary);
      makePrimary.addEventListener("click", async () => {
        if (deletingAccount || accountManagementBusy) return;
        const target = subs[subIndex];
        const zh = currentLang === "zh";
        const credit = accountType === "creditCards";
        const differentCurrency = credit && target.currency !== account.currency;
        const message = zh
          ? `将“${target.name}”独立为主账户？原有账单和账户信息会保留。`
          : `Make "${target.name}" a primary account? Its entries and account information will be retained.`;
        const creditWarning = credit
          ? (differentCurrency
            ? (zh ? "\n币种不同，信用额度和额度提醒将清空；账单日、还款日和时区将复制。已还清记录不会复制。" : "\nBecause the currencies differ, the credit limit and alert will be cleared. Statement date, due date and time zone will be copied, but paid records will not.")
            : (zh ? "\n账单日、还款日、额度、额度提醒和时区将复制；已还清记录不会复制。请检查独立后的额度。" : "\nStatement date, due date, credit limit, alert and time zone will be copied, but paid records will not. Check the resulting credit limit."))
          : "";
        const draftWarning = getDraftState() !== initialDraft
          ? (zh ? "\n尚未保存的账户修改将丢失。" : "\nUnsaved account changes will be lost.")
          : "";
        if (!confirm(message + creditWarning + draftWarning)) return;
        deletingAccount = true;
        accountManagementBusy = true;
        wrapper.querySelectorAll(".account-edit-delete, .account-promote-sub").forEach(button => { button.disabled = true; });
        addSubButton.disabled = true;
        document.getElementById("save-btn-headerbar").disabled = true;
        try {
          await promoteSubAccount(repoId, accountType, accountId, target.id);
          showStatusMessage(zh ? "子账户已独立" : "Sub-account made primary", "success");
        } catch (error) {
          console.error("Failed to make sub-account primary", error);
          showStatusMessage(error.message || (zh ? "账户更新失败，请检查同步状态。" : "Account update failed. Check sync status."), "error", 8000);
        } finally {
          deletingAccount = false;
          accountManagementBusy = false;
          document.getElementById("save-btn-headerbar").disabled = false;
          if (latestPage === "account-edit" && latestOptions.activeRepoId === repoId &&
              latestOptions.accountId === accountId) renderAccountEditPage(repoId, accountType, accountId);
        }
      });
    }
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "account-edit-delete";
    deleteButton.textContent = currentLang === "zh"
      ? (subIndex === null ? "删除主账户" : "删除子账户")
      : (subIndex === null ? "Delete primary account" : "Delete sub-account");
    panel.appendChild(deleteButton);
    deleteButton.addEventListener("click", () => {
      if (deletingAccount) return;
      const target = subIndex === null ? account : subs[subIndex];
      confirmManagedAccountDeletion(repoId, accountType, accountId, subIndex === null ? null : target.id, {
        hasDraftChanges: getDraftState() !== initialDraft,
        onStart: () => {
          deletingAccount = true;
          wrapper.querySelectorAll(".account-edit-delete").forEach(button => { button.disabled = true; });
          addSubButton.disabled = true;
          document.getElementById("save-btn-headerbar").disabled = true;
        },
        onFinish: () => {
          deletingAccount = false;
          wrapper.querySelectorAll(".account-edit-delete").forEach(button => { button.disabled = false; });
          addSubButton.disabled = false;
          document.getElementById("save-btn-headerbar").disabled = false;
        },
        onComplete: async () => {
          const currentParent = settingsMap[repoId]?.accounts[accountType]?.find(item => item.id === accountId);
          if (!currentParent) {
            historyStack = historyStack.filter((item, index) =>
              index === historyStack.length - 1 || item[0] !== "account-detail" ||
              item[2]?.activeRepoId !== repoId || item[2]?.accountId !== accountId);
            await goBack();
          } else if (subIndex !== null && !(currentParent["sub-accounts"] || []).some(item => item.id === target.id)) {
            renderAccountEditPage(repoId, accountType, accountId);
          }
        }
      });
    });
  });
}

async function promoteSubAccount(repoId, accountType, accountId, childId) {
  const zh = currentLang === "zh";
  const accounts = settingsMap[repoId]?.accounts[accountType];
  const parent = accounts?.find(item => item.id === accountId);
  const child = parent?.["sub-accounts"]?.find(item => item.id === childId);
  if (!child || findAccountById(repoId, child.id)?.account !== child) {
    throw new Error(zh ? "账户已更改，请刷新后重试。" : "Accounts have changed. Refresh and try again.");
  }
  assertAccountCanHaveChildren(repoId, parent);
  getAccountDeletionEntryIds(repoId, parent, child);
  parent["sub-accounts"].splice(parent["sub-accounts"].indexOf(child), 1);
  child["sub-accounts"] = [];
  if (accountType === "creditCards") {
    for (const field of ["statementDate", "dueDate", "timeZoneOffset"]) {
      if (Object.prototype.hasOwnProperty.call(parent, field)) child[field] = parent[field];
    }
    if (parent.currency === child.currency) {
      for (const field of ["creditLimit", "creditAlertThreshold"]) {
        if (Object.prototype.hasOwnProperty.call(parent, field)) child[field] = parent[field];
      }
    } else {
      delete child.creditLimit;
      delete child.creditAlertThreshold;
    }
    delete child.paidStatus;
  }
  delete parent._pendingSubOrder;
  accounts.splice(accounts.indexOf(parent) + 1, 0, child);
  const expectedChild = JSON.stringify(child);
  const expectedChildren = JSON.stringify(parent["sub-accounts"].map(item => item.id));
  settingsMap[repoId].updatedAt = Math.max(Date.now(), (settingsMap[repoId].updatedAt || 0) + 1);
  await saveLocalJsonData("ledger-settings.json", settingsMap);
  queueSyncChange({ repoId }, `子账户独立：${child.name}`, `Made sub-account independent: ${child.name}`);
  const synced = settingsMap[repoId]?.accounts[accountType] || [];
  const syncedParent = synced.find(item => item.id === accountId);
  if (JSON.stringify(synced.find(item => item.id === child.id)) !== expectedChild ||
      !syncedParent || JSON.stringify((syncedParent["sub-accounts"] || []).map(item => item.id)) !== expectedChildren) {
    throw new Error(zh ? "同步覆盖了账户更改，请检查同步状态。" : "Sync overwrote the account change. Check sync status.");
  }
}

function confirmManagedAccountDeletion(repoId, accountType, accountId, subAccountId, {
  hasDraftChanges = false, onStart, onFinish, onComplete
}) {
  const zh = currentLang === "zh";
  const account = settingsMap[repoId]?.accounts[accountType]?.find(item => item.id === accountId);
  const target = subAccountId === null ? account : account?.["sub-accounts"]?.find(item => item.id === subAccountId);
  if (!target) {
    alert(zh ? "账户不存在，请刷新后重试。" : "Account not found. Refresh and try again.");
    return;
  }
  if (subAccountId === null && (account["sub-accounts"] || []).length) {
    alert(zh ? "请先删除所有子账户，才能删除主账户。" : "Delete all sub-accounts before deleting the primary account.");
    return;
  }
  let entryIds;
  try {
    entryIds = getAccountDeletionEntryIds(repoId, account, target);
  } catch (error) {
    console.error("Cannot determine account transactions for deletion", error);
    alert(zh
      ? "无法确定部分交易所属的账户。请先检查同名同币种账户及相关历史交易，再删除账户。"
      : "Some transactions cannot be reliably matched to an account. Check accounts with the same name and currency and their historical transactions before deleting the account.");
    return;
  }
  const draftWarning = hasDraftChanges
    ? (zh ? "<br><br>尚未保存的账户修改将丢失。" : "<br><br>Unsaved account changes will be lost.")
    : "";
  const defaultsWarning = accountIsDefault(repoId, accountType, target)
    ? (zh ? "<br><br>该账户用于交易模版；删除后将改用其他可用账户，若没有可用账户则需先新增账户。" : "<br><br>This account is used in transaction templates. Another available account will be used, or you will need to add an account.")
    : "";
  let deleting = false;
  showPopupWindow({
    title: zh ? "确认删除账户" : "Confirm account deletion",
    message: (zh
      ? `删除该账户将永久删除其下的所有交易（共 ${entryIds.size} 条），包括关联的转账。此操作无法撤销。`
      : `Deleting this account will permanently delete all of its transactions (${entryIds.size}), including transfers. This cannot be undone.`) + defaultsWarning + draftWarning,
    buttons: [
      { text: zh ? "取消" : "Cancel", primary: true, onClick: () => {} },
      {
        text: zh ? "删除" : "Delete",
        onClick: async () => {
          if (deleting) return;
          deleting = true;
          onStart();
          try {
            await deleteManagedAccount(repoId, accountType, accountId, target.id, subAccountId !== null, entryIds);
          } catch (error) {
            console.error("Failed to delete account", error);
            alert(zh ? "删除账户失败或同步未完成，请检查账户、交易和网络状态。" : "Account deletion failed or sync did not complete. Check your accounts, transactions, and connection.");
          } finally {
            onFinish();
          }
          await onComplete();
        }
      }
    ],
    onOutsideClick: overlay => overlay.remove()
  });
}

function accountDefaultFields(settings) {
  return [
    [settings.defaults.expense, "accountType", "account", "accountIcon"],
    [settings.defaults.income, "accountType", "account", "accountIcon"],
    [settings.defaults.balance, "accountType", "account", "accountIcon"],
    [settings.defaults.transfer, "fromType", "fromAccount", "fromAccountIcon"],
    [settings.defaults.transfer, "toType", "toAccount", "toAccountIcon"]
  ];
}

function accountIsDefault(repoId, accountType, account) {
  return accountDefaultFields(settingsMap[repoId]).some(([defaults, type, name]) =>
    defaults[type] === accountType && defaults[name] === account.name);
}

function repairAccountDefaults(repoId, deletedType = "", deletedName = "") {
  const settings = settingsMap[repoId];
  const replacement = accountTypes.flatMap(type =>
    (settings.accounts[type] || []).flatMap(account =>
      (account["sub-accounts"] || []).length
        ? account["sub-accounts"].map(sub => ({ type, account: sub }))
        : [{ type, account }])
  )[0];
  for (const [defaults, type, name, icon] of accountDefaultFields(settings)) {
    if (deletedType
      ? defaults[type] !== deletedType || defaults[name] !== deletedName
      : defaults[type] || defaults[name]) continue;
    if (findSelectedAccount(repoId, defaults[type], defaults[name], false)) continue;
    defaults[type] = replacement?.type || "";
    defaults[name] = replacement?.account.name || "";
    defaults[icon] = replacement?.account.icon || "";
  }
}

function getAccountDeletionEntryIds(repoId, parent, target) {
  if (!target?.id || !localLedgerDataMap[repoId]) throw new Error("Account or ledger data is unavailable");
  const entries = localLedgerDataMap[repoId];
  const ids = new Set();
  for (const match of getAccountMatches(repoId)) {
    const entry = entries[match.entryId];
    if (!entry) throw new Error("Account match refers to a missing transaction");
    if (match.status === "unresolved" && match.candidates.length === 0) {
      throw new Error("A transaction account cannot be matched");
    }
    const idField = match.side === "fromAccount" ? "fromAccountId"
      : match.side === "toAccount" ? "toAccountId" : "accountId";
    const mayMatch = match.candidates.some(candidate => candidate.source === target) ||
      entry[idField] === target.id ||
      (target !== parent && entry[idField] === parent.id && match.candidates.length === 0);
    if (!mayMatch) continue;
    if (match.status === "unresolved") throw new Error("Ambiguous account transaction");
    const currencyField = match.side === "fromAccount" ? "fromCurrency"
      : match.side === "toAccount" ? "toCurrency" : "currency";
    const possibleParents = accountTypes.flatMap(type => settingsMap[repoId].accounts[type] || [])
      .filter(account => (account["sub-accounts"] || []).length &&
        (!entry[idField] || entry[idField] === account.id) &&
        account.name === entry[match.side] && account.currency === entry[currencyField]);
    if (possibleParents.length) throw new Error("Transaction may belong to a primary account");
    if (match.candidates[0].source === target) ids.add(match.entryId);
  }
  return ids;
}

async function deleteManagedAccount(repoId, accountType, accountId, targetId, isSubAccount, confirmedEntryIds) {
  const accounts = settingsMap[repoId].accounts[accountType];
  const parent = accounts.find(account => account.id === accountId);
  if (!parent) throw new Error("Primary account no longer exists");
  const subs = parent["sub-accounts"] || [];
  const target = isSubAccount ? subs.find(sub => sub.id === targetId) : parent;
  if (!target || (!isSubAccount && subs.length)) throw new Error("Account cannot be deleted");
  const entryIds = getAccountDeletionEntryIds(repoId, parent, target);
  if (entryIds.size !== confirmedEntryIds.size || [...entryIds].some(id => !confirmedEntryIds.has(id))) {
    throw new Error("Account transactions changed after confirmation");
  }
  for (const entryId of entryIds) {
    const entry = localLedgerDataMap[repoId][entryId];
    removeEntryFromTagMap(settingsMap, repoId, entry);
    delete localLedgerDataMap[repoId][entryId];
  }
  if (isSubAccount) {
    subs.splice(subs.indexOf(target), 1);
    delete parent._pendingSubOrder;
  } else {
    accounts.splice(accounts.indexOf(parent), 1);
  }
  repairAccountDefaults(repoId, accountType, target.name);
  settingsMap[repoId].updatedAt = Math.max(Date.now(), (settingsMap[repoId].updatedAt || 0) + 1);
  await saveLocalJsonData("localLedgerDataMap.json", localLedgerDataMap);
  await saveLocalJsonData("ledger-settings.json", settingsMap);
  queueSyncChange({ repoId }, `删除账户：${target.name}`, `Deleted account: ${target.name}`);
  const syncedParent = settingsMap[repoId]?.accounts[accountType]?.find(account => account.id === accountId);
  if (isSubAccount ? syncedParent?.["sub-accounts"]?.some(sub => sub.id === targetId) : syncedParent) {
    throw new Error("Cloud data restored the deleted account during sync");
  }
}

function createSectionHeader(text) {
  const h = document.createElement("div");
  h.className = "edit-section-header";
  h.textContent = text;
  return h;
}

function createTextareaRow(label, key, value) {
  const row = document.createElement("div");
  row.className = "form-row";
  const labelElement = document.createElement("label");
  labelElement.textContent = label;
  const textarea = document.createElement("textarea");
  textarea.dataset.key = key;
  textarea.value = value ?? "";
  row.append(labelElement, textarea);
  return row;
}

async function saveAccountEdits(repoId, accountType, accountId) {
  const account = settingsMap[repoId].accounts[accountType]
    .find(a => a.id === accountId);

  const container = document.getElementById("account-edit-content");
  let creditAlertThreshold = null;
  if (accountType === "creditCards") {
    creditAlertThreshold = readAccountAmount(container.querySelector('input[name="creditAlertThreshold"]'));
    if (Number.isNaN(creditAlertThreshold)) {
      alert(currentLang === "zh" ? "请输入有效的可用额度提醒额" : "Enter a valid available credit alert threshold");
      return;
    }
  }

  // MAIN FIELDS
  account.name = container.querySelector('input[name="name"]').value.trim();
  account.icon = container.querySelector('input[name="icon"]').value.trim();
  account.currency = container.querySelector('select[name="currency"]').value.trim();
  account.exclude = container.querySelector('input[name="exclude"]').checked;
  account.notes = container.querySelector('textarea[data-key="notes"]').value.trim();

  // CREDIT CARD FIELDS
  if (accountType === "creditCards") {
    const sd = container.querySelector('select[name="statementDate"]').value.trim();
    const dd = container.querySelector('select[name="dueDate"]').value.trim();
    const newOffset = container.querySelector('select[name="timeZoneOffset"]').value;
    const cl = container.querySelector('input[name="creditLimit"]').value.trim();
    const cleaned = cl.replace(/,/g, "");

    if (account.statementDate && account.dueDate && String(account.timeZoneOffset ?? "") !== newOffset) {
      const oldCycle = getCycleDates(account.statementDate, account.dueDate, account.timeZoneOffset).cycleStart;
      if (isCyclePaid(repoId, accountType, accountId, oldCycle)) {
        setCyclePaid(repoId, accountType, accountId, oldCycle, true);
      }
    }
    account.statementDate = sd ? parseInt(sd) : null;
    account.dueDate = dd ? parseInt(dd) : null;
    account.timeZoneOffset = newOffset;
    account.creditLimit = cleaned ? parseFloat(cleaned) : null;
    account.creditAlertThreshold = creditAlertThreshold;

    // Normalize invalid values
    if (account.statementDate < 1 || account.statementDate > 31) account.statementDate = null;
    if (account.dueDate < 1 || account.dueDate > 31) account.dueDate = null;
    if (isNaN(account.creditLimit)) account.creditLimit = null;
  }

  // STORED VALUE CARD FIELDS
  if (accountType === "storedValueCards") {
    account.cardNumber = container.querySelector('input[name="cardNumber"]').value.trim();
    account.pin = container.querySelector('input[name="pin"]').value.trim();
  }

  // SUB-ACCOUNTS
  const subs = account["sub-accounts"] ?? [];
  subs.forEach((sub, index) => {
    sub.name = container.querySelector(`input[name="sub-${index}-name"]`).value.trim();
    sub.icon = container.querySelector(`input[name="sub-${index}-icon"]`).value.trim();
    sub.currency = container.querySelector(`select[name="sub-${index}-currency"]`).value.trim();
    sub.exclude = container.querySelector(`input[name="sub-${index}-exclude"]`).checked;
    sub.notes = container.querySelector(`textarea[data-key="sub-${index}-notes"]`).value.trim();
  });

  if (account._pendingSubOrder) {
    const newSubs = [];
    account._pendingSubOrder.forEach(i => {
      newSubs.push(account["sub-accounts"][i]);
    });
    account["sub-accounts"] = newSubs;
    delete account._pendingSubOrder;
  }

  // UPDATE TIMESTAMP
  settingsMap[repoId].updatedAt = nextSyncTimestamp(settingsMap[repoId].updatedAt ?? 0);

  // Save locally and mark the change for synchronization.
  await saveLocalJsonData("ledger-settings.json", settingsMap);
  queueSyncChange({ repoId }, `修改账户：${account.name}`, `Edited account: ${account.name}`);

  goBack();
}

function renderAccountAddPage({ activeRepoId, mode, accountType, accountId }) {
  const container = document.getElementById("account-add-content");
  const isSub = mode === "sub";
  const parent = isSub
    ? settingsMap[activeRepoId]?.accounts[accountType]?.find(account => account.id === accountId)
    : null;
  if (isSub && !parent) {
    container.textContent = currentLang === "zh" ? "找不到父账户。" : "Parent account not found.";
    return;
  }
  const t = translations[currentLang];

  container.innerHTML = `
    <div class="account-add">
      ${isSub ? `
        <div class="account-add-panel account-add-parent">
          <div class="field-label">${currentLang === "en" ? "Parent Account" : "父账户"}</div>
          <div class="field-value"></div>
        </div>
      ` : ""}
      ${!isSub ? `
        <div class="account-add-panel">
          <label class="account-add-field" for="add-account-type">
            <span class="field-label">${currentLang === "en" ? "Account Type" : "账户类型"}</span>
            <select id="add-account-type" class="field-input">
              <option value="">${currentLang === "en" ? "Select an account type" : "请选择账户类型"}</option>
              ${accountTypes.map(type => `<option value="${type}">${t[type]}</option>`).join("")}
            </select>
          </label>
        </div>
      ` : ""}
      <div id="add-account-fields"></div>
    </div>
  `;
  if (parent) container.querySelector(".field-value").textContent = parent.name;

  const typeSelect = document.getElementById("add-account-type");

  // For main accounts: wait for user to pick type
  // For sub-accounts: immediately render fields
  if (isSub) {
    renderAccountAddFields(accountType, true);
  } else {
    typeSelect.onchange = () => {
      renderAccountAddFields(typeSelect.value, false);
    };
  }
}

function renderAccountAddFields(type, isSub) {
  const container = document.getElementById("add-account-fields");

  if (container.dataset.initialized) {
    container.hidden = !type;
    container.querySelectorAll("[data-account-type]").forEach(panel => {
      panel.hidden = panel.dataset.accountType !== type;
    });
    return;
  }

  if (!type) {
    return;
  }

  let html = `
    <div class="account-add-panel">
      <label class="account-add-field" for="acc-name">
        <span class="field-label">${currentLang === "en" ? "Name" : "名称"}</span>
        <input id="acc-name" class="field-input">
      </label>
      <div class="account-add-pair">
        <div class="account-add-field">
          <span id="acc-icon-label" class="field-label">${currentLang === "en" ? "Icon" : "图标"}</span>
          <button id="acc-icon-button" type="button" class="field-input account-add-icon" aria-labelledby="acc-icon-label">${currentLang === "en" ? "Choose an icon" : "选择图标"}</button>
          <input id="acc-icon" type="hidden">
        </div>
        <label class="account-add-field" for="acc-currency">
          <span class="field-label">${currentLang === "en" ? "Currency" : "货币"}</span>
          <select id="acc-currency" class="field-input currency-select">
            ${supportedCurrencies.map(currency => `<option value="${currency}">${formatCurrencyLabel(currency)}</option>`).join("")}
          </select>
        </label>
      </div>
      <label class="account-add-field account-add-notes" for="acc-notes">
        <span class="field-label">${currentLang === "en" ? "Notes" : "备注"}</span>
        <textarea id="acc-notes" class="field-input" rows="2"></textarea>
      </label>
    </div>
  `;

  if (!isSub) {
    html += `
      <div class="account-add-panel" data-account-type="creditCards">
        <div class="account-add-pair">
          <label class="account-add-field" for="acc-statement">
            <span class="field-label">${currentLang === "en" ? "Statement Date" : "账单日"}</span>
            <select id="acc-statement" class="field-input">
              <option value=""></option>
              ${Array.from({ length: 31 }, (_, index) => `<option value="${index + 1}">${index + 1}</option>`).join("")}
            </select>
          </label>
          <label class="account-add-field" for="acc-due">
            <span class="field-label">${currentLang === "en" ? "Due Date" : "还款日"}</span>
            <select id="acc-due" class="field-input">
              <option value=""></option>
              ${Array.from({ length: 31 }, (_, index) => `<option value="${index + 1}">${index + 1}</option>`).join("")}
            </select>
          </label>
        </div>
        <label class="account-add-field" for="acc-timezone">
          <span class="field-label">${currentLang === "en" ? "Time zone" : "时区"}</span>
          <select id="acc-timezone" class="field-input">${timeZoneOptions()}</select>
        </label>
        <label class="account-add-field" for="acc-limit">
          <span class="field-label">${currentLang === "en" ? "Credit Limit" : "信用额度"}</span>
          <input id="acc-limit" type="text" inputmode="decimal" class="field-input" autocomplete="off">
        </label>
        <label class="account-add-field" for="acc-credit-alert">
          <span class="field-label">${currentLang === "en" ? "Available Credit Alert" : "可用额度提醒额"}</span>
          <input id="acc-credit-alert" type="text" inputmode="decimal" class="field-input" autocomplete="off" placeholder="${currentLang === "en" ? "Leave blank to disable" : "留空不提醒"}">
        </label>
      </div>
    `;
  }

  html += `
      <div class="account-add-panel" data-account-type="storedValueCards">
        <label class="account-add-field" for="acc-cardnum">
          <span class="field-label">${currentLang === "en" ? "Card Number" : "卡号"}</span>
          <input id="acc-cardnum" class="field-input">
        </label>
        <label class="account-add-field" for="acc-pin">
          <span class="field-label">${currentLang === "en" ? "PIN" : "密码"}</span>
          <input id="acc-pin" class="field-input">
        </label>
      </div>
    `;

  html += `
    <label class="account-add-panel account-add-exclude" for="acc-exclude">
      <span class="field-label">${currentLang === "en" ? "Exclude from totals" : "不计入汇总"}</span>
      <input id="acc-exclude" type="checkbox" class="field-checkbox">
    </label>
  `;

  container.innerHTML = html;
  container.dataset.initialized = "true";
  container.querySelectorAll("[data-account-type]").forEach(panel => {
    panel.hidden = panel.dataset.accountType !== type;
  });
  const currencySelect = container.querySelector("#acc-currency");
  currencySelect.value = baseCurrency;

  const alertInput = container.querySelector("#acc-credit-alert");
  if (alertInput) alertInput.parentElement.replaceWith(createCreditAlertField(alertInput));
  container.querySelectorAll("#acc-limit, #acc-credit-alert").forEach(setupAccountAmountInput);

  const iconButton = container.querySelector("#acc-icon-button");
  iconButton.addEventListener("click", event => {
    event.stopPropagation();
    const picker = showIconPicker(iconButton, container.querySelector("#acc-icon"));
    iconButton.closest(".account-add-pair").insertAdjacentElement("afterend", picker);
  });
}

async function saveAccountAdd({ activeRepoId, mode, accountType, accountId }) {

  const typeSelect = mode === "main"
    ? document.getElementById("add-account-type").value
    : accountType;
  if (!typeSelect) {
    alert(currentLang === "en" ? "Select an account type" : "请选择账户类型");
    return;
  }

  // -----------------------------
  // 1. Read common fields
  // -----------------------------
  const name = document.getElementById("acc-name")?.value.trim();
  const icon = document.getElementById("acc-icon")?.value.trim();
  const currency = document.getElementById("acc-currency")?.value.trim();
  const notes = document.getElementById("acc-notes")?.value.trim();
  const exclude = document.getElementById("acc-exclude")?.checked || false;

  if (!name) {
    alert(currentLang === "en" ? "Name is required" : "名称不能为空");
    return;
  }

  // Base object for both main + sub
  const base = { name, icon, id: crypto.randomUUID(), currency, notes, exclude };

  // -----------------------------
  // 3. Type-specific fields
  // -----------------------------
  if (typeSelect === "creditCards") {
    base.statementDate = parseInt(document.getElementById("acc-statement")?.value) || null;
    base.dueDate = parseInt(document.getElementById("acc-due")?.value) || null;

    if (mode === "main") {
      const limit = readAccountAmount(document.getElementById("acc-limit"));
      if (Number.isNaN(limit)) {
        alert(currentLang === "en" ? "Enter a valid credit limit" : "请输入有效的信用额度");
        return;
      }
      const threshold = readAccountAmount(document.getElementById("acc-credit-alert"));
      if (Number.isNaN(threshold)) {
        alert(currentLang === "en" ? "Enter a valid available credit alert threshold" : "请输入有效的可用额度提醒额");
        return;
      }
      base.creditLimit = limit;
      base.creditAlertThreshold = threshold;
      base.timeZoneOffset = document.getElementById("acc-timezone").value;
    }
  }

  if (typeSelect === "storedValueCards") {
    base.cardNumber = document.getElementById("acc-cardnum")?.value.trim() || "";
    base.pin = document.getElementById("acc-pin")?.value.trim() || "";
  }

  // -----------------------------
  // 4. Save MAIN account
  // -----------------------------
  if (mode === "main") {
    base["sub-accounts"] = [];

    settingsMap[activeRepoId].accounts[typeSelect].push(base);
  }

  // -----------------------------
  // 5. Save SUB account
  // -----------------------------
  if (mode === "sub") {
    const account = settingsMap[activeRepoId].accounts[accountType]
      .find(a => a.id === accountId);
    try {
      assertAccountCanHaveChildren(activeRepoId, account);
    } catch (error) {
      showStatusMessage(error.message, "error", 8000);
      return;
    }
    if (!account["sub-accounts"]) account["sub-accounts"] = [];
    account["sub-accounts"].push(base);
  }
  repairAccountDefaults(activeRepoId);

  // -----------------------------
  // 6. Persist locally and mark the change for synchronization.
  // -----------------------------
  settingsMap[activeRepoId].updatedAt = Math.max(Date.now(), (settingsMap[activeRepoId].updatedAt || 0) + 1);
  await saveLocalJsonData("ledger-settings.json", settingsMap);
  queueSyncChange({ repoId: activeRepoId }, `新增账户：${base.name}`, `Added account: ${base.name}`);
  if (mode === "sub") {
    const parent = settingsMap[activeRepoId]?.accounts[accountType]?.find(account => account.id === accountId);
    if (!parent?.["sub-accounts"]?.some(sub => sub.id === base.id)) {
      showStatusMessage(currentLang === "zh" ? "同步覆盖了新增子账户，请检查同步状态。" : "Sync overwrote the new sub-account. Check sync status.", "error", 8000);
      return;
    }
    try {
      assertAccountCanHaveChildren(activeRepoId, parent);
    } catch (error) {
      showStatusMessage(error.message, "error", 8000);
      return;
    }
  }

  goBack();
}

async function loadLabels(activeRepoId, task, type, title) {
  const t = translations[currentLang];

  const deleteBtn = document.getElementById("delete-btn-headerbar");
  deleteBtn.style.color = "var(--muted)";
  deleteBtn.style.pointerEvents = "none";

  const container = document.getElementById(task + "-labels-container");
  container.innerHTML = "";

  // Repo data
  const repoSettings = settingsMap[activeRepoId];
  const repoInfo = selectedRepos.ledgerRepos.find(r => r.id === activeRepoId);

  const block = document.createElement("div");
  block.classList.add("repo-block");

  let primaryCategories = repoSettings[type];
  if (!primaryCategories || primaryCategories.length === 0) {
    const emptyMsg = document.createElement("button");
    emptyMsg.classList.add("primary-category");
    emptyMsg.textContent = t.noPrimaryCategories;
    emptyMsg.style.background = "none";
    block.appendChild(emptyMsg);

  } else {
    if (task === "order-labels") {
      const notes = document.createElement("div");
      notes.style.color = "var(--muted)";
      notes.style.fontStyle = "italic";
      notes.innerHTML = t.labelDeletionInstructions;
      block.appendChild(notes);

      const checkedCountText = document.createElement("div");
      checkedCountText.style.color = "var(--muted)";
      checkedCountText.style.fontStyle = "italic";
      block.appendChild(checkedCountText);
      block.checkedCountText = checkedCountText;
    }

    if (["expense-categories", "income-categories"].includes(type)) {

      if (task !== "order-labels") {
        const [addRow, addWrapper] = createAddCategoryRow(
          t.createPrimaryCategory,
          `<span class="icon-content">➕</span>`,
          block,
          block,
          activeRepoId,
          task,
          type,
          title,
          false,
          true
        );
        block.appendChild(addWrapper);
      }

      for (const category of repoSettings[type]) {
        const [row, primaryWrapper] = createCategoryRow(
          category.primary,
          category.icon,
          block,
          block,
          activeRepoId,
          task,
          type,
          title,
          false,
          true
        );

        let secondaryCategories = category.secondaries;

        if (!secondaryCategories || secondaryCategories.length === 0) {
          const emptyMsg = document.createElement("button");
          emptyMsg.classList.add("secondary-category");
          emptyMsg.textContent = t.noSecondaryCategories;

          const categoryWrapper = document.createElement("div");
          categoryWrapper.classList.add("secondary-wrapper");
          categoryWrapper.appendChild(emptyMsg);
          primaryWrapper.appendChild(categoryWrapper);

        } else {
          for (const secondaryCategory of category.secondaries) {
            createCategoryRow(
              secondaryCategory.name,
              secondaryCategory.icon,
              primaryWrapper,
              block,
              activeRepoId,
              task,
              type,
              title,
              true,
              true,
              category.primary
            );
          }
        }

        if (task !== "order-labels") {
          const [secAddRow, secAddWrapper] = createAddCategoryRow(
            t.createSecondaryCategory,
            `<span class="icon-content">➕</span>`,
            primaryWrapper,
            block,
            activeRepoId,
            task,
            type,
            title,
            true,
            true,
            category.primary
          );
          primaryWrapper.appendChild(secAddWrapper);
        }
      }

      if (task !== "order-labels") {
        const [addRow, addWrapper] = createAddCategoryRow(
          t.createPrimaryCategory,
          `<span class="icon-content">➕</span>`,
          block,
          block,
          activeRepoId,
          task,
          type,
          title,
          false,
          true
        );
        block.appendChild(addWrapper);
      }

    } else {
      // Labels (not categories)
      if (task !== "order-labels") {
        const [addRow, addWrapper] = createAddCategoryRow(
          t.createLabel,
          `<span class="icon-content">➕</span>`,
          block,
          block,
          activeRepoId,
          task,
          type,
          title,
          false,
          false
        );
        block.appendChild(addWrapper);
      }

      for (const label of repoSettings[type]) {
        createCategoryRow(
          label.name,
          label.icon,
          block,
          block,
          activeRepoId,
          task,
          type,
          title,
          false,
          false
        );
      }

      if (task !== "order-labels") {
        const [addRow, addWrapper] = createAddCategoryRow(
          t.createLabel,
          `<span class="icon-content">➕</span>`,
          block,
          block,
          activeRepoId,
          task,
          type,
          title,
          false,
          false
        );
        block.appendChild(addWrapper);
      }
    }
  }

  container.appendChild(block);
}

function createAddCategoryRow(name, icon, parentWrapper, block, repoId, task, type, title, isSecondary, hasSecondary, parentName = null) {
  // wrapper for one row
  const categoryWrapper = document.createElement("div");
  categoryWrapper.classList.add(isSecondary ? "secondary-wrapper" : "category-wrapper");
  categoryWrapper.classList.add("category-add-wrapper");

  // inner row container
  const rowContent = document.createElement("div");
  rowContent.classList.add(isSecondary ? "secondary-category-row" : "primary-category-row");

  // main button
  const addBtn = document.createElement("button");
  addBtn.innerHTML = `${icon} ${name.trim()}`;
  addBtn.classList.add(isSecondary ? "secondary-category" : "primary-category");

  // assemble row
  rowContent.appendChild(addBtn);

  // attach to wrapper
  categoryWrapper.appendChild(rowContent);
  parentWrapper.appendChild(categoryWrapper);

  addBtn.addEventListener("click", () => {
    // remove any existing input row
    const existingRow = block.querySelector(".labels-input-row");
    if (existingRow) existingRow.remove();

    // create a new empty input row
    const inputRow = createCategoryInputRow(repoId, task, type, title, hasSecondary, {
      label: "",
      icon: "",
      isSecondary,
      parentName
    });

    rowContent.after(inputRow);
  });

  return [rowContent, categoryWrapper];
}

function createCategoryInputRow(activeRepoId, task, type, title, hasSecondary, options = {}) {
  // options: { primaryDocId, isSecondary, parentId, label, icon, onSave }
  const t = translations[currentLang];

  const inputRow = document.createElement("div");
  inputRow.classList.add("labels-input-row");

  // icon button
  const iconBtn = document.createElement("button");
  iconBtn.innerHTML = options.icon || "Icon";
  iconBtn.classList.add("icon");

  iconBtn.addEventListener("click", (e) => {
    e.stopPropagation();

    const wrapper = showIconPicker(iconBtn);

    inputRow.insertAdjacentElement("afterend", wrapper);
  });

  // Text input
  const nameInput = document.createElement("input");
  nameInput.type = "text";
  if (options.isSecondary) {
    nameInput.placeholder = t.secondaryCategoryName;
  } else {
    if (hasSecondary) {
      nameInput.placeholder = t.primaryCategoryName;
    } else {
      nameInput.placeholder = t.labelName;
    }
  }
  nameInput.classList.add("labels-primary-input");
  if (options.label) {
    nameInput.value = options.label;
  }

  // Tick button
  const tickBtn = document.createElement("button");
  tickBtn.textContent = "✔︎";
  tickBtn.classList.add("labels-tick-btn");

  // Cancel button
  const cancelBtn = document.createElement("button");
  cancelBtn.textContent = "✘";
  cancelBtn.classList.add("labels-cancel-btn");

  cancelBtn.addEventListener("click", async () => {
    loadLabels(activeRepoId, task, type, title);
  })

  tickBtn.addEventListener("click", async () => {
    const icon = iconBtn.innerHTML !== "Icon" ? iconBtn.innerHTML : `<span class="icon-content">🏷️</span>`;
    const name = nameInput.value.trim();

    if (!name) {
      showStatusMessage(
        currentLang === "en"
          ? "The input name must not be empty"
          : "输入的名称不能为空",
        "error"
      );
      return;
    }

    const categories = settingsMap[activeRepoId][type];

    // ============================================================
    // WITH SECONDARIES (expense/income)
    // ============================================================
    if (hasSecondary) {
      const primaryNames = categories.map(c => c.primary);
      const secondaryNames = categories.flatMap(c => c.secondaries.map(s => s.name));
      const allNames = [...primaryNames, ...secondaryNames];

      const valid = name === options.label || !allNames.includes(name);
      if (!valid) {
        showStatusMessage(
          currentLang === "en"
            ? "The input name must not match any existing categories"
            : "输入的名称不能与现有项目重复",
          "error"
        );
        return;
      }

      // ------------------------------------------------------------
      // EDIT PRIMARY
      // ------------------------------------------------------------
      if (options.label && !options.isSecondary) {
        const updated = categories.map(cat =>
          cat.primary === options.label
            ? { ...cat, primary: name, icon }
            : cat
        );

        settingsMap[activeRepoId][type] = updated;
      }

      // ------------------------------------------------------------
      // EDIT SECONDARY
      // ------------------------------------------------------------
      else if (options.label && options.isSecondary) {
        const updated = categories.map(cat => {
          if (cat.primary !== options.parentName) return cat;

          return {
            ...cat,
            secondaries: cat.secondaries.map(sec =>
              sec.name === options.label
                ? { ...sec, name, icon }
                : sec
            )
          };
        });

        settingsMap[activeRepoId][type] = updated;
      }

      // ------------------------------------------------------------
      // ADD PRIMARY
      // ------------------------------------------------------------
      else if (!options.isSecondary) {
        const newPrimary = { primary: name, icon, secondaries: [] };
        settingsMap[activeRepoId][type] = [...categories, newPrimary];
      }

      // ------------------------------------------------------------
      // ADD SECONDARY
      // ------------------------------------------------------------
      else {
        const updated = categories.map(cat =>
          cat.primary === options.parentName
            ? { ...cat, secondaries: [...cat.secondaries, { name, icon }] }
            : cat
        );

        settingsMap[activeRepoId][type] = updated;
      }
    }

    // ============================================================
    // FLAT STRUCTURE (collections, subjects)
    // ============================================================
    else {
      const valid = name === options.label || !categories.some(item => item.name === name);
      if (!valid) {
        showStatusMessage(
          currentLang === "en"
            ? "The input name must not match any existing items"
            : "输入的名称不能与现有条目重复",
          "error"
        );
        return;
      }

      let updated;

      // EDIT
      if (options.label) {
        updated = categories.map(item =>
          item.name === options.label
            ? { ...item, name, icon }
            : item
        );
      }

      // ADD
      else {
        updated = [...categories, { name, icon }];
      }

      settingsMap[activeRepoId][type] = updated;
    }

    settingsMap[activeRepoId].updatedAt = nextSyncTimestamp(settingsMap[activeRepoId].updatedAt ?? 0);
    await saveLocalJsonData("ledger-settings.json", settingsMap);
    queueSyncChange({ repoId: activeRepoId }, `${options.label ? "修改" : "新增"}${title}：${name}`, `${options.label ? "Edited" : "Added"} ${title}: ${name}`);
    loadLabels(activeRepoId, task, type, title);
  });

  inputRow.appendChild(iconBtn);
  inputRow.appendChild(nameInput);
  inputRow.appendChild(tickBtn);
  inputRow.appendChild(cancelBtn);

  return inputRow;
}

function showIconPicker(iconBtn, iconInput = null) {
  const t = translations[currentLang];

  // Always remove any existing wrapper before creating a new one
  const existingWrapper = document.querySelector(".icon-picker-wrapper");
  if (existingWrapper) existingWrapper.remove();

  const wrapper = document.createElement("div");
  wrapper.classList.add("icon-picker-wrapper");

  // --- TAB BUTTONS ---
  const tabRow = document.createElement("div");
  tabRow.style.display = "flex";
  tabRow.style.gap = "0.5rem";
  tabRow.style.marginBottom = "0.5rem";

  const emojiTab = document.createElement("button");
  emojiTab.textContent = "Emoji";
  emojiTab.classList.add("glass-popup-btn", "primary");

  const iconTab = document.createElement("button");
  iconTab.textContent = "Icon";
  iconTab.classList.add("glass-popup-btn");

  // --- CANCEL BUTTON --- 
  const cancelBtn = document.createElement("button");
  cancelBtn.textContent = t.cancel;
  cancelBtn.addEventListener("click", () => hideWrapper(wrapper));

  tabRow.appendChild(emojiTab);
  tabRow.appendChild(iconTab);
  tabRow.appendChild(cancelBtn);

  // --- CONTENT AREA --- 
  const contentArea = document.createElement("div");

  const emojiPicker = document.createElement("emoji-picker");
  emojiPicker.addEventListener("emoji-click", event => {
    iconBtn.innerHTML = `<span class="icon-content">${event.detail.unicode}</span>`;
    iconBtn.classList.add("selected");
    if (iconInput) iconInput.value = iconBtn.innerHTML;
    hideWrapper(wrapper);
  });

  // --- ICON PICKER --- 
  const iconGrid = document.createElement("div");
  iconGrid.classList.add("icon-picker-grid");

  fetch("./icons/manifest.json")
    .then(res => {
      if (!res.ok) throw new Error(`Icon manifest request failed: ${res.status}`);
      return res.json();
    })
    .then(files => {
      files.forEach(file => {
        const item = document.createElement("div");
        item.classList.add("icon-picker-item");

        const img = document.createElement("img");
        img.src = `./icons/${file}`;
        item.appendChild(img);

        item.addEventListener("click", () => {
          iconBtn.innerHTML = `<span class="icon-content"><img src="./icons/${file}" class="icon-img"></span>`;
          iconBtn.classList.add("selected");
          if (iconInput) iconInput.value = iconBtn.innerHTML;
          hideWrapper(wrapper);
        });

        iconGrid.appendChild(item);
      });
    })
    .catch(error => {
      console.error("Failed to load icons", error);
      iconGrid.textContent = currentLang === "en" ? "Unable to load icons." : "无法加载图标。";
    });


  // --- INITIAL CONTENT ---
  contentArea.appendChild(emojiPicker);

  // --- TAB SWITCHING ---
  emojiTab.addEventListener("click", () => {
    emojiTab.classList.add("primary");
    iconTab.classList.remove("primary");
    contentArea.innerHTML = "";
    contentArea.appendChild(emojiPicker);
  });

  iconTab.addEventListener("click", () => {
    iconTab.classList.add("primary");
    emojiTab.classList.remove("primary");
    contentArea.innerHTML = "";
    contentArea.appendChild(iconGrid);
  });

  // --- BUILD WRAPPER ---
  wrapper.appendChild(tabRow);
  wrapper.appendChild(contentArea);

  requestAnimationFrame(() => wrapper.classList.add("show"));

  // --- OUTSIDE CLICK ---
  const outsideClickHandler = (ev) => {
    if (!wrapper.contains(ev.target) && ev.target !== iconBtn) {
      hideWrapper(wrapper);
      document.removeEventListener("click", outsideClickHandler);
    }
  };
  document.addEventListener("click", outsideClickHandler);

  return wrapper
}

function hideWrapper(wrapper) {
  wrapper.classList.remove("show"); // start fade out
  wrapper.addEventListener("transitionend", () => wrapper.remove(), { once: true });
}

function handleDeleteClick(block, activeRepoId, task, type, title, hasSecondary) {
  const primaryChecked = block.querySelectorAll('.order-checkbox[data-type="primary"]:checked').length;
  const secondaryChecked = block.querySelectorAll('.order-checkbox[data-type="secondary"]:checked').length;

  let message = "";

  if (currentLang === "en") {
    if (hasSecondary) {
      if (primaryChecked > 0) {
        message += `You selected ${primaryChecked} primary categories. `;
        message += `Deleting them will permanently remove all associated secondary categories and transactions.<br><br>`;
      }

      if (secondaryChecked > 0) {
        message += `You selected ${secondaryChecked} secondary categories. `;
        message += `Deleting them will permanently remove all associated transactions.`;
      }
    } else {
      if (primaryChecked > 0) {
        message += `You selected ${primaryChecked} labels. `;
        message += `Deleting them will permanently remove all associated transactions.`;
      }
    }

  } else {
    if (hasSecondary) {
      if (primaryChecked > 0) {
        message += `您选择了 ${primaryChecked} 个一级分类。`;
        message += `删除它们将永久删除其下所有二级分类及其关联的交易。<br><br>`;
      }

      if (secondaryChecked > 0) {
        message += `您选择了 ${secondaryChecked} 个二级分类。`;
        message += `删除它们将永久删除所有关联的交易。`;
      }
    } else {
      if (primaryChecked > 0) {
        message += `您选择了 ${primaryChecked} 个标签。`;
        message += `删除它们将永久删除所有关联的交易。`;
      }
    }
  }

  showPopupWindow({
    title: currentLang === "en" ? "Confirm Deletion" : "确认删除",
    message,
    buttons: [
      {
        text: currentLang === "en" ? "Cancel" : "取消",
        primary: true,
        onClick: () => { }
      },
      {
        text: currentLang === "en" ? "Delete" : "删除",
        onClick: async () => {
          const primaryToDelete = [...block.querySelectorAll('.order-checkbox[data-type="primary"]:checked')]
            .map(cb => cb.dataset.name);

          const secondaryToDelete = [...block.querySelectorAll('.order-checkbox[data-type="secondary"]:checked')]
            .map(cb => ({
              parent: cb.dataset.parent,
              name: cb.dataset.name
            }));

          const categories = settingsMap[activeRepoId][type];

          for (const pName of primaryToDelete) {
            let idx;
            if (type === "collections" || type === "subjects") {
              idx = categories.findIndex(p => p.name === pName);
            } else {
              idx = categories.findIndex(p => p.primary === pName);
            }
            if (idx !== -1) categories.splice(idx, 1);
          }

          for (const { parent, name } of secondaryToDelete) {
            const parentObj = categories.find(p => p.primary === parent);
            if (!parentObj) continue;

            const arr = parentObj.secondaries;
            const idx = arr.findIndex(s => s.name === name);
            if (idx !== -1) arr.splice(idx, 1);
          }

          settingsMap[activeRepoId][type] = categories;
          settingsMap[activeRepoId].updatedAt = nextSyncTimestamp(settingsMap[activeRepoId].updatedAt ?? 0);
          await saveLocalJsonData("ledger-settings.json", settingsMap);
          queueSyncChange({ repoId: activeRepoId }, `删除${title}：${[...primaryToDelete, ...secondaryToDelete.map(item => item.name)].join("、")}`, `Deleted ${title}: ${[...primaryToDelete, ...secondaryToDelete.map(item => item.name)].join(", ")}`);

          loadLabels(activeRepoId, task, type, title);
        }
      }
    ],
    onOutsideClick: (overlay) => { overlay.remove(); } // simply remove overlay
  });
}

function createCategoryRow(name, icon, parentWrapper, block, activeRepoId, task, type, title, isSecondary, hasSecondary, parentName = null) {
  // wrapper for one row
  const categoryWrapper = document.createElement("div");
  categoryWrapper.classList.add(isSecondary ? "secondary-wrapper" : "category-wrapper");

  // inner row container
  const rowContent = document.createElement("div");
  rowContent.classList.add(isSecondary ? "secondary-category-row" : "primary-category-row");

  // If ordering mode → insert checkbox BEFORE the button 
  if (task === 'order-labels') {
    const checkboxWrapper = document.createElement("div");
    checkboxWrapper.classList.add("order-checkbox-wrapper");

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.classList.add("order-checkbox");
    checkbox.dataset.name = name;
    checkbox.dataset.type = isSecondary ? "secondary" : "primary";
    if (isSecondary) {
      checkbox.dataset.parent = parentName;
    }

    checkboxWrapper.appendChild(checkbox);
    rowContent.appendChild(checkboxWrapper);

    checkbox.addEventListener("change", () => {
      const checked = block.querySelectorAll(".order-checkbox:checked");
      const checkedCount = checked.length;

      const primaryChecked = block.querySelectorAll('.order-checkbox[data-type="primary"]:checked').length;
      const secondaryChecked = block.querySelectorAll('.order-checkbox[data-type="secondary"]:checked').length;

      // Update UI text
      if (hasSecondary) {
        block.checkedCountText.textContent =
          currentLang === 'en'
            ? `${checkedCount} selected (${primaryChecked} primary, ${secondaryChecked} secondary)`
            : `已勾选 ${checkedCount} 项（一级 ${primaryChecked} 项，二级 ${secondaryChecked} 项）`;
      } else {
        block.checkedCountText.textContent =
          currentLang === 'en'
            ? `${checkedCount} selected `
            : `已勾选 ${checkedCount} 项`;
      }

      const deleteBtn = document.getElementById("delete-btn-headerbar");

      // Disable delete button
      if (checkedCount < 1) {
        deleteBtn.style.color = "var(--muted)";
        deleteBtn.style.pointerEvents = "none";

        // Always remove listener if it exists
        if (deleteBtn._deleteListener) {
          deleteBtn.removeEventListener("click", deleteBtn._deleteListener);
          deleteBtn._deleteListener = null;
        }
        return;
      }

      // Enable delete button
      deleteBtn.style.color = "var(--primary)";
      deleteBtn.style.pointerEvents = "auto";

      // Always remove old listener first
      if (deleteBtn._deleteListener) {
        deleteBtn.removeEventListener("click", deleteBtn._deleteListener);
      }

      // Create a fresh listener
      deleteBtn._deleteListener = () => handleDeleteClick(block, activeRepoId, task, type, title, hasSecondary);

      // Add it again
      deleteBtn.addEventListener("click", deleteBtn._deleteListener);
    });
  }

  // main button
  const btn = document.createElement("button");
  btn.innerHTML = `${icon} ${name.trim()}`;
  btn.classList.add(isSecondary ? "secondary-category" : "primary-category");

  // Add identifiers 
  btn.dataset.name = name;
  btn.dataset.type = isSecondary ? "secondary" : "primary";
  btn.dataset.parentName = parentName;
  rowContent.dataset.name = name;
  rowContent.dataset.type = btn.dataset.type;
  rowContent.dataset.parentName = parentName;
  rowContent.appendChild(btn);

  // attach to wrapper
  categoryWrapper.appendChild(rowContent);
  parentWrapper.appendChild(categoryWrapper);

  if (task === 'order-labels') {
    const handle = document.createElement("div");
    handle.classList.add("drag-handle");
    handle.textContent = "≡";
    rowContent.appendChild(handle);
  } else { // not for the order-labels-page
    // edit + delete buttons
    const editBtn = document.createElement("button");
    editBtn.textContent = "✏️";
    editBtn.classList.add("label-edit-btn");

    const deleteBtn = document.createElement("button");
    deleteBtn.textContent = "🗑️";
    deleteBtn.classList.add("label-delete-btn");

    rowContent.appendChild(editBtn);
    rowContent.appendChild(deleteBtn);

    // === EDIT HANDLER ===
    editBtn.addEventListener("click", () => {
      // remove any existing input row
      const existingRow = block.querySelector(".labels-input-row");
      if (existingRow) existingRow.remove();

      // create a new input row with current values
      const inputRow = createCategoryInputRow(activeRepoId, task, type, title, hasSecondary, {
        label: name,
        icon: icon,
        isSecondary,
        parentName
      });

      rowContent.after(inputRow);
    });

    // === DELETE HANDLER ===
    deleteBtn.addEventListener("click", async () => {
      if (!confirm("Delete this category?")) return;

      const categories = settingsMap[activeRepoId][type];

      let updatedCategories;

      if (isSecondary) { // Remove secondary from its parent
        updatedCategories = categories.map(cat => {
          if (cat.primary === parentName) {
            return {
              ...cat,
              secondaries: cat.secondaries.filter(sec => sec.name !== name)
            };
          }
          return cat;
        });

      } else { // Remove entire primary category
        updatedCategories = categories.filter(cat => cat.primary !== name);
      }

      settingsMap[activeRepoId][type] = updatedCategories;
      settingsMap[activeRepoId].updatedAt = nextSyncTimestamp(settingsMap[activeRepoId].updatedAt ?? 0);
      await saveLocalJsonData("ledger-settings.json", settingsMap);
      queueSyncChange({ repoId: activeRepoId }, `删除分类：${name}`, `Deleted category: ${name}`);

      loadLabels(activeRepoId, task, type, title);
    });

    // gesture handling: swipe, right-click, or long press
    let startX = 0;
    btn.addEventListener("touchstart", e => {
      startX = e.touches[0].clientX;
    });
    btn.addEventListener("touchend", e => {
      if (rowContent.classList.contains("card-sort-source")) return;
      const endX = e.changedTouches[0].clientX;
      if (startX - endX > 50) {
        // Remove "has-actions" from any wrapper
        block.querySelectorAll(".has-actions").forEach(wrapper => {
          wrapper.classList.remove("has-actions");
        });

        // Remove "show" from any edit/delete buttons
        block.querySelectorAll(".show").forEach(btn => {
          btn.classList.remove("show");
        });

        showActions(categoryWrapper, editBtn, deleteBtn);
      } else {
        hideActions(categoryWrapper, editBtn, deleteBtn);
      }
    });

    // RIGHT CLICK
    btn.addEventListener("contextmenu", e => {
      e.preventDefault();
      const isVisible = categoryWrapper.classList.contains("has-actions");
      if (isVisible) {
        hideActions(categoryWrapper, editBtn, deleteBtn);
      } else {
        // Remove "has-actions" from any wrapper
        block.querySelectorAll(".has-actions").forEach(wrapper => {
          wrapper.classList.remove("has-actions");
        });

        // Remove "show" from any edit/delete buttons
        block.querySelectorAll(".show").forEach(btn => {
          btn.classList.remove("show");
        });

        showActions(categoryWrapper, editBtn, deleteBtn);
      }
    });

    // LEFT CLICK
    btn.addEventListener("click", e => {
      e.preventDefault();
      hideActions(categoryWrapper, editBtn, deleteBtn);
    });
  }

  attachCardSorting(rowContent, {
    list: block,
    selector: ".primary-category-row[data-name], .secondary-category-row[data-name]",
    allowInside: (source, target) => hasSecondary && target.dataset.type === "primary" &&
      (isSecondary || !source.parentElement.querySelector(".secondary-category-row")),
    canStart: e => !e.target.closest("input, .label-edit-btn, .label-delete-btn"),
    shrinkInside: !hasSecondary,
    previewInside: isSecondary,
    dragClass: hasSecondary && !isSecondary ? "card-sort-primary-drag" : null,
    getHighlight: hasSecondary ? (source, target, position) => {
      if (isSecondary) {
        const primary = target.dataset.type === "primary"
          ? target : target.parentElement.parentElement.querySelector(":scope > .primary-category-row[data-name]");
        return { element: primary, classes: ["card-sort-category-parent"] };
      }
      return position === "inside" ? { element: target, classes: ["card-sort-inside"] } : null;
    } : null,
    getUnit: item => [item.parentElement],
    getPlacement: (source, target, position) => {
      const sourceWrapper = source.parentElement;
      const targetWrapper = target.parentElement;
      if (source.dataset.type === "primary" && target.dataset.type === "secondary") return null;
      if (source.dataset.type === "primary" && position === "inside") {
        if (sourceWrapper.querySelector(".secondary-category-row")) return null;
        return { parent: targetWrapper, before: null };
      }
      if (source.dataset.type === "secondary" && target.dataset.type === "primary") {
        return { parent: targetWrapper, before: target.nextSibling };
      }
      return {
        parent: targetWrapper.parentNode,
        before: position === "before" ? targetWrapper : targetWrapper.nextSibling
      };
    },
    onDrop: async (target, position) => {
      await reorderCategory({
        activeRepoId, hasSecondary, draggedName: name,
        draggedType: isSecondary ? "secondary" : "primary", draggedParent: parentName,
        targetName: target.dataset.name, targetType: target.dataset.type,
        targetParent: target.dataset.parentName, position, type
      });
      if (latestPage === task && latestOptions?.activeRepoId === activeRepoId && latestOptions?.type === type) {
        await loadLabels(activeRepoId, task, type, title);
      }
    }
  });

  return [rowContent, categoryWrapper];
}

async function reorderCategory({
  activeRepoId,
  hasSecondary,
  draggedName,
  draggedType,
  draggedParent,
  targetName,
  targetType,
  targetParent,
  position,
  type
}) {
  const zh = currentLang === "zh";
  const settings = settingsMap[activeRepoId];
  if (!settings || !Array.isArray(settings[type])) {
    throw new Error(zh ? "无法读取分类，请刷新后重试。" : "Categories are unavailable. Refresh and try again.");
  }
  const categories = structuredClone(settings[type]);
  const invalid = () => { throw new Error(zh ? "无法移动该分类，请检查分类层级和数据。" : "Cannot move this category. Check its hierarchy and data."); };
  let migration = null;
  if (!hasSecondary) {
    const source = categories.find(item => item.name === draggedName);
    const target = categories.find(item => item.name === targetName);
    if (!source || !target || source === target) return invalid();
    categories.splice(categories.indexOf(source), 1);
    categories.splice(categories.indexOf(target) + (position === "after" ? 1 : 0), 0, source);
  } else {
    const names = categories.flatMap(item => [item.primary, ...(item.secondaries || []).map(sub => sub.name)]);
    if (names.filter(value => value === draggedName).length !== 1 ||
        names.filter(value => value === targetName).length !== 1) return invalid();
    const sourceParent = categories.find(item => item.primary === (draggedType === "primary" ? draggedName : draggedParent));
    const destination = categories.find(item => item.primary === (targetType === "primary" ? targetName : targetParent));
    if (!sourceParent || !destination || draggedName === targetName ||
        !Array.isArray(sourceParent.secondaries) || !Array.isArray(destination.secondaries)) return invalid();
    if (draggedType === "primary") {
      if (targetType !== "primary") return invalid();
      if (position === "inside") {
        if (sourceParent.secondaries.length) {
          throw new Error(zh ? "有二级分类的一级分类不能移入其他分类。" : "A category with subcategories cannot be moved inside another category.");
        }
        migration = { oldPrimary: draggedName, oldSecondary: null, newPrimary: destination.primary, newSecondary: draggedName, primaryIcon: destination.icon, secondaryIcon: sourceParent.icon };
        categories.splice(categories.indexOf(sourceParent), 1);
        const moved = { ...sourceParent, name: sourceParent.primary };
        delete moved.primary;
        delete moved.secondaries;
        destination.secondaries.push(moved);
      } else {
        categories.splice(categories.indexOf(sourceParent), 1);
        categories.splice(categories.indexOf(destination) + (position === "after" ? 1 : 0), 0, sourceParent);
      }
    } else {
      const source = sourceParent.secondaries.find(item => item.name === draggedName);
      if (!source) return invalid();
      let target = null;
      if (targetType === "secondary") {
        target = destination.secondaries.find(item => item.name === targetName);
        if (!target || target === source) return invalid();
      }
      if (sourceParent !== destination) {
        migration = { oldPrimary: sourceParent.primary, oldSecondary: source.name, newPrimary: destination.primary, newSecondary: source.name, primaryIcon: destination.icon, secondaryIcon: source.icon };
      }
      sourceParent.secondaries.splice(sourceParent.secondaries.indexOf(source), 1);
      const index = target ? destination.secondaries.indexOf(target) + (position === "after" ? 1 : 0) : 0;
      destination.secondaries.splice(index, 0, source);
    }
  }

  const flow = type === "expense-categories" ? "expense" : "income";
  const updates = [];
  const originalSettings = structuredClone(settings);
  const originalLog = migration ? structuredClone(localLogMap[activeRepoId] || []) : null;
  const originalEntries = [];
  if (migration) {
    const entries = localLedgerDataMap[activeRepoId];
    if (!entries) return invalid();
    for (const [key, entry] of Object.entries(entries)) {
      if (entry.type !== flow || entry.primaryCategory !== migration.oldPrimary) continue;
      if (migration.oldSecondary === null && entry.secondaryCategory) {
        throw new Error(zh ? "该一级分类有历史二级分类账目，请先检查账目后再移动。" : "This category has entries with historical subcategories. Check them before moving it.");
      }
      if (migration.oldSecondary !== null && entry.secondaryCategory !== migration.oldSecondary) continue;
      updates.push([key, { ...entry, primaryCategory: migration.newPrimary, secondaryCategory: migration.newSecondary, lastModifiedTimestamp: getFormattedTime() }]);
    }
    const defaults = settings.defaults?.[flow];
    if (migration.oldSecondary === null && defaults?.primary === migration.oldPrimary && defaults.secondary) return invalid();
    const message = zh
      ? `移动“${draggedName}”将同时更新 ${updates.length} 笔历史账目和相关默认分类。是否继续？`
      : `Moving "${draggedName}" will update ${updates.length} entries and any matching default category. Continue?`;
    if (!confirm(message)) return false;
    if (defaults?.primary === migration.oldPrimary &&
        (migration.oldSecondary === null || defaults.secondary === migration.oldSecondary)) {
      Object.assign(defaults, { primary: migration.newPrimary, secondary: migration.newSecondary, primaryIcon: migration.primaryIcon || "", secondaryIcon: migration.secondaryIcon || "" });
    }
    for (const [key, entry] of updates) {
      originalEntries.push([key, entries[key]]);
      entries[key] = entry;
    }
    localLogMap[activeRepoId] ||= [];
    for (const [, entry] of updates) localLogMap[activeRepoId].push({ mode: "overwrite", newEntry: entry, entryId: entry.entryId, timestamp: Date.now() });
    localLogMap[activeRepoId] = localLogMap[activeRepoId].slice(-1000);
  }
  settings[type] = categories;
  settings.updatedAt = Math.max(Date.now(), (settings.updatedAt || 0) + 1);
  const expectedDefaults = migration ? JSON.stringify(settings.defaults?.[flow]) : null;
  try {
    if (migration) {
      await saveLocalJsonData("localLedgerDataMap.json", localLedgerDataMap);
      await saveLocalJsonData("localLogMap.json", localLogMap);
    }
    await saveLocalJsonData("ledger-settings.json", settingsMap);
  } catch (error) {
    settingsMap[activeRepoId] = originalSettings;
    if (migration) {
      for (const [key, entry] of originalEntries) localLedgerDataMap[activeRepoId][key] = entry;
      localLogMap[activeRepoId] = originalLog;
    }
    try {
      if (migration) {
        await saveLocalJsonData("localLedgerDataMap.json", localLedgerDataMap);
        await saveLocalJsonData("localLogMap.json", localLogMap);
      }
      await saveLocalJsonData("ledger-settings.json", settingsMap);
    } catch (rollbackError) {
      console.error("Failed to restore category data after save failure", rollbackError);
      throw new Error(zh ? "分类保存和本地恢复均失败，请立即检查账目及备份。" : "Saving and restoring category data failed. Check the ledger and backups immediately.");
    }
    throw error;
  }
  queueSyncChange({ repoId: activeRepoId }, `调整分类：${draggedName}`, `Moved category: ${draggedName}`);
  if (JSON.stringify(settingsMap[activeRepoId]?.[type]) !== JSON.stringify(categories) ||
      (migration && JSON.stringify(settingsMap[activeRepoId]?.defaults?.[flow]) !== expectedDefaults) ||
      updates.some(([key, entry]) => JSON.stringify(localLedgerDataMap[activeRepoId]?.[key]) !== JSON.stringify(entry))) {
    throw new Error(zh ? "同步覆盖了分类或账目更改，请检查同步状态。" : "Sync overwrote the category or entry changes. Check sync status.");
  }
  if (migration) {
    for (const draft of [workspace.create, ...Object.values(workspace.transactions)]) {
      const value = draft?.[flow];
      if (value?.repoId === activeRepoId && value.primaryCategory === migration.oldPrimary &&
          (migration.oldSecondary === null || value.secondaryCategory === migration.oldSecondary)) {
        value.primaryCategory = migration.newPrimary;
        value.secondaryCategory = migration.newSecondary;
        value.primaryCategoryIcon = migration.primaryIcon || "";
        value.secondaryCategoryIcon = migration.secondaryIcon || "";
        value.catInnerHTML = `${migration.newPrimary} &gt; ${migration.newSecondary}`;
      }
    }
  }
  return true;
}

function showActions(wrapper, editBtn, deleteBtn) {
  wrapper.classList.add("has-actions");
  editBtn.classList.add("show");
  deleteBtn.classList.add("show");
}

function hideActions(wrapper, editBtn, deleteBtn) {
  wrapper.classList.remove("has-actions");
  editBtn.classList.remove("show");
  deleteBtn.classList.remove("show");
}

// Attach swipe detection to the whole nav
const nav = document.querySelector('.bottom-nav');
const buttons = Array.from(nav.querySelectorAll('button'));

nav.addEventListener('touchstart', (e) => {
  startX = e.touches[0].clientX;
});

nav.addEventListener('touchend', (e) => {
  endX = e.changedTouches[0].clientX;
  handleSwipe();

  startX = 0;
  endX = 0;
});

// block right click
nav.addEventListener("contextmenu", (e) => { e.preventDefault(); });

function handleSwipe() {
  const activeIndex = buttons.findIndex(btn => btn.classList.contains('active'));
  const threshold = 50; // minimum px swipe distance

  if (endX - startX > threshold) {
    // swipe right → go to previous tab
    if (activeIndex > 0) {
      const prevBtn = buttons[activeIndex - 1];
      prevBtn.click(); // triggers showPage()
    }
  } else if (startX - endX > threshold) {
    // swipe left → go to next tab
    if (activeIndex < buttons.length - 1) {
      const nextBtn = buttons[activeIndex + 1];
      nextBtn.click(); // triggers showPage()
    }
  }
}

function enablePageSwipe(pageEl) {
  if (pageEl._swipeEnabled) return;
  pageEl._swipeEnabled = true;

  let startX = 0, startY = 0;
  let dx = 0, dy = 0;
  let isDragging = false;
  let direction = null; // "horizontal" | "vertical"

  const EDGE_ZONE = 20;
  const LOCK_THRESHOLD = 12;   // px before locking direction
  const MAX_VERTICAL = 100;    // max vertical movement allowed for back swipe

  const onStart = e => {
    const pagesWrapper = document.getElementById("pages-wrapper");
    const activeRoute = historyStack[historyStack.length - 1]?.[0];
    if (pagesWrapper.classList.contains("page-stack-layout") &&
        pageEl !== getStackPageElement(activeRoute)) {
      isDragging = false;
      return;
    }

    const t = e.touches[0];
    const x = t.clientX;
    const y = t.clientY;

    if (x < EDGE_ZONE) {
      isDragging = false;
      return;
    }

    if (e.target.closest("input, textarea, [contenteditable], .fe-entry-block, .account-card")) {
      isDragging = false;
      return;
    }

    e.stopPropagation();
    startX = x;
    startY = y;
    dx = dy = 0;
    direction = null;
    isDragging = true;
    document.body.style.setProperty("--active-pane-swipe-x", "0px");
    pageEl.style.transition = "none";
  };

  const onMove = e => {
    if (!isDragging) return;

    const t = e.touches[0];
    dx = t.clientX - startX;
    dy = Math.abs(t.clientY - startY);

    // Not enough movement yet → don't decide
    if (!direction && Math.abs(dx) < LOCK_THRESHOLD && dy < LOCK_THRESHOLD) {
      return;
    }

    // Decide direction once
    if (!direction) {
      direction = Math.abs(dx) > Math.abs(dy) ? "horizontal" : "vertical";
    }

    // Vertical → cancel swipe, allow scroll
    if (direction === "vertical") {
      isDragging = false;
      return;
    }

    // Horizontal swipe
    if (dx > 0) {
      pageEl.style.transform = `translateX(${dx}px)`;
      if (document.getElementById("pages-wrapper").classList.contains("page-stack-layout")) {
        document.body.style.setProperty("--active-pane-swipe-x", `${dx}px`);
      }
    }
  };

  const onEnd = () => {
    if (!isDragging) return;
    isDragging = false;

    const threshold = pageEl.clientWidth * 1 / 5;
    pageEl.style.transition = "transform 0.3s ease";

    if (dx > threshold && dy < MAX_VERTICAL) {
      pageEl.style.transform = "translateX(110%)";
      document.body.style.setProperty("--active-pane-swipe-x", `${pageEl.clientWidth * 1.1}px`);
      pageEl.dataset.pageSwipeDismissed = "true";
      if (document.getElementById("pages-wrapper").classList.contains("page-stack-layout")) {
        previewPageStackReturn(pageEl);
      }
      setTimeout(() => onReturnButton(), 300);
    } else {
      pageEl.style.transform = "translateX(0)";
      document.body.style.setProperty("--active-pane-swipe-x", "0px");
    }
  };

  // Save handlers so we can remove them later
  pageEl._swipeHandlers = { onStart, onMove, onEnd };

  pageEl.addEventListener("touchstart", onStart);
  pageEl.addEventListener("touchmove", onMove);
  pageEl.addEventListener("touchend", onEnd);
}

function disablePageSwipe(pageEl) {
  if (!pageEl._swipeEnabled) return;

  const { onStart, onMove, onEnd } = pageEl._swipeHandlers || {};

  pageEl.removeEventListener("touchstart", onStart);
  pageEl.removeEventListener("touchmove", onMove);
  pageEl.removeEventListener("touchend", onEnd);

  pageEl._swipeEnabled = false;
  pageEl._swipeHandlers = null;
}

function getStackPageElement(pageName) {
  const pageId = pageName.includes("create") ? "transaction-page" : `${pageName}-page`;
  return document.getElementById(pageId);
}

function toggleFocusedPage() {
  const entry = historyStack[historyStack.length - 1];
  entry[3] = !entry[3];
  syncPageStackLayout();
}
window.toggleFocusedPage = toggleFocusedPage;

function updateFocusPageButton() {
  const button = document.getElementById("focus-page-btn");
  const focused = button.getAttribute("aria-pressed") === "true";
  const label = focused
    ? (currentLang === "zh" ? "恢复多页面视图" : "Restore multiple pages")
    : (currentLang === "zh" ? "展开当前页面" : "Expand current page");
  button.setAttribute("aria-label", label);
  button.title = label;
  button.querySelector("path").setAttribute("d", focused
    ? "M3 8h5V3m8 0v5h5M8 21v-5H3m18 0h-5v5"
    : "M8 3H3v5M16 3h5v5M3 16v5h5m13-5v5h-5");
}

function previewPageStackReturn(page, moveHeader = false) {
  if (historyStack.slice(0, -1).some(([name]) => getStackPageElement(name) === page)) return;
  page.classList.remove("stack-entering");
  pageStackDeparting = page;
  pageStackDeparting.moveHeaderOnReturn = moveHeader;
  syncPageStackLayout();
}

function syncPageStackLayout(enteringPage = null, animateEntry = false) {
  const pagesWrapper = document.getElementById("pages-wrapper");
  if (!pagesWrapper) return;

  const wasStackLayout = pagesWrapper.classList.contains("page-stack-layout");
  const maxVisiblePages = Math.min(4, Math.max(1, Math.floor(pagesWrapper.clientWidth / 360)));
  const pageEntries = new Map();
  const layoutStack = pageStackDeparting ? historyStack.slice(0, -1) : historyStack;
  layoutStack.forEach(([pageName], historyIndex) => {
    const element = getStackPageElement(pageName);
    if (element?.id === "transaction-page" && layoutStack[historyIndex][4] !== transactionRenderedHistoryId) return;
    if (element) {
      const entry = pageEntries.get(element);
      if (entry) {
        entry.lastIndex = historyIndex;
        entry.pageName = pageName;
      } else {
        pageEntries.set(element, { pageName, element, firstIndex: historyIndex, lastIndex: historyIndex });
      }
    }
  });

  const visiblePages = [...pageEntries.values()]
    .sort((a, b) => b.lastIndex - a.lastIndex)
    .slice(0, maxVisiblePages)
    .sort((a, b) => a.firstIndex - b.firstIndex);
  const activeEntry = layoutStack[layoutStack.length - 1];
  const focused = Boolean(activeEntry?.[3]);
  if (focused && visiblePages.length > 1) {
    const activeElement = getStackPageElement(activeEntry[0]);
    visiblePages.splice(0, visiblePages.length, ...visiblePages.filter(({ element }) => element === activeElement));
  }
  const visibleElements = new Set(visiblePages.map(({ element }) => element));
  const transactionPage = document.getElementById("transaction-page");
  if (openSelector && !visibleElements.has(transactionPage) && pageStackDeparting !== transactionPage) {
    closeSelector();
  }

  const isStackLayout = visiblePages.length > 1 || !!pageStackDeparting || (focused && pageEntries.size > 1);
  pagesWrapper.classList.toggle("page-stack-layout", isStackLayout);
  document.body.classList.toggle("page-stack-layout", isStackLayout);
  if (isStackLayout || wasStackLayout) {
    const homePage = document.getElementById("home-page");
    document.getElementById("home-nav").style.display = visibleElements.has(homePage) || pageStackDeparting === homePage ? "flex" : "none";
    document.getElementById("transaction-nav").style.display = visibleElements.has(transactionPage) || pageStackDeparting === transactionPage ? "flex" : "none";
    requestAnimationFrame(updateNavScrollPadding);
  }

  if (!pageStackDeparting) {
    const focusButton = document.getElementById("focus-page-btn");
    const canFocus = maxVisiblePages > 1 && pageEntries.size > 1;
    focusButton.style.display = focused || canFocus ? "flex" : "none";
    focusButton.setAttribute("aria-pressed", String(focused));
    updateFocusPageButton();
  }

  if (!isStackLayout) {
    for (const page of pagesWrapper.querySelectorAll(".stack-positioned")) {
      page.classList.remove("stack-positioned", "stack-visible", "stack-hidden");
      page.style.removeProperty("left");
      page.style.removeProperty("right");
      page.style.removeProperty("width");
      page.style.removeProperty("height");
      page.style.removeProperty("transition");
      page.style.removeProperty("z-index");
      page.style.removeProperty("transform");
      if (page === visiblePages[visiblePages.length - 1]?.element) {
        page.style.transform = "translateX(0%)";
      }
    }
    document.body.style.removeProperty("--active-pane-left");
    document.body.style.removeProperty("--active-pane-width");
    document.body.style.removeProperty("--active-pane-swipe-x");
    document.body.style.removeProperty("--header-pane-left");
    document.body.style.removeProperty("--header-pane-width");
    return;
  }

  const activePage = getStackPageElement(layoutStack[layoutStack.length - 1]?.[0]);
  const activeIndex = visiblePages.findIndex(({ element }) => element === activePage);
  const activePaneIndex = activeIndex < 0 ? visiblePages.length - 1 : activeIndex;
  if (!pageStackDeparting) {
    document.body.style.setProperty("--active-pane-left", `${activePaneIndex * 100 / visiblePages.length}%`);
    document.body.style.setProperty("--active-pane-width", `${100 / visiblePages.length}%`);
    document.body.style.removeProperty("--header-pane-left");
    document.body.style.removeProperty("--header-pane-width");
  } else if (pageStackDeparting.moveHeaderOnReturn) {
    document.body.style.setProperty("--header-pane-left", `${activePaneIndex * 100 / visiblePages.length}%`);
    document.body.style.setProperty("--header-pane-width", `${100 / visiblePages.length}%`);
  }

  for (const page of pagesWrapper.querySelectorAll(".base-page, .page")) {
    page.classList.add("stack-positioned");
    const visible = visibleElements.has(page) || page === pageStackDeparting;
    page.classList.toggle("stack-hidden", !visible);
    page.classList.toggle("stack-visible", visible);
  }
  if (pageStackDeparting) {
    pageStackDeparting.style.zIndex = String(visiblePages.length + 2);
  }

  visiblePages.forEach(({ element }, index) => {
    element.style.left = `${index * 100 / visiblePages.length}%`;
    element.style.right = "auto";
    element.style.width = `${100 / visiblePages.length}%`;
    element.style.height = "calc(100% - 3.5rem - var(--banner-height))";
    element.style.zIndex = String(element === activePage ? visiblePages.length + 1 : index + 1);
    element.style.transition = "left 0.3s ease, width 0.3s ease, transform 0.3s ease";
    element.style.transform = "translateX(0)";

    if (element === enteringPage && animateEntry) {
      element.classList.remove("stack-entering");
      void element.offsetWidth;
      element.classList.add("stack-entering");
      element.addEventListener("animationend", event => {
        if (event.target === element && event.animationName === "stack-page-enter") {
          element.classList.remove("stack-entering");
        }
      }, { once: true });
    }
  });
  if (!pageStackDeparting) {
    document.body.style.setProperty("--active-pane-swipe-x", "0px");
  }
}

const pageStackResizeObserver = new ResizeObserver(() => syncPageStackLayout());
pageStackResizeObserver.observe(document.getElementById("pages-wrapper"));
window.addEventListener("resize", () => syncPageStackLayout());

// --- Language Switcher ---
async function setLanguage(lang, sync = true) {
  currentLang = lang;
  const t = translations[lang];
  updateExchangeRateStatus();
  updateFocusPageButton();

  // Login text
  document.getElementById("return-btn").textContent = t.back;
  document.getElementById("search-btn-headerbar").setAttribute("aria-label", t.searchAction);
  document.getElementById("add-btn-headerbar").setAttribute("aria-label", t.addAction);
  const bookmarkBtn = document.getElementById("bookmark-btn-headerbar");
  bookmarkBtn.setAttribute("aria-label", bookmarkBtn.getAttribute("aria-pressed") === "true" ? t.removeBookmarkAction : t.bookmarkAction);
  document.getElementById("save-btn-headerbar").setAttribute("aria-label", t.saveAction);
  const pinBtn = document.getElementById("pin-btn-headerbar");
  pinBtn.setAttribute("aria-label", t.pinEntryAction);
  pinBtn.title = t.pinEntryAction;
  const manageAccountBtn = document.getElementById("manage-btn-headerbar");
  manageAccountBtn.setAttribute("aria-label", t.manageAccount);
  manageAccountBtn.title = t.manageAccount;
  const accountsSettingsBtn = document.getElementById("accounts-settings-btn");
  accountsSettingsBtn.setAttribute("aria-label", currentLang === "zh" ? "账户设置" : "Account settings");
  accountsSettingsBtn.title = currentLang === "zh" ? "账户设置" : "Account settings";

  // Home text
  document.getElementById("home-balance").textContent = t.incomeMinusExpense;

  // Transaction page
  document.getElementById("save-btn-nav").textContent = t.save;
  const tabs = document.querySelectorAll('.transaction-tabs .tab-btn');
  tabs[0].textContent = t.expense;
  tabs[1].textContent = t.income;
  tabs[2].textContent = t.transfer;
  tabs[3].textContent = t.balance;
  document.querySelectorAll('.transaction-household-title')
    .forEach(el => el.textContent = t.household);
  document.querySelectorAll('.transaction-category-title')
    .forEach(el => el.textContent = t.category);
  document.querySelectorAll('.transaction-account-title')
    .forEach(el => el.textContent = t.account);
  document.querySelectorAll('.transaction-time-title')
    .forEach(el => el.textContent = t.time);
  document.getElementById("today-btn").textContent = t.today;
  document.getElementById("now-btn").textContent = t.now;
  document.querySelectorAll('.selector-close')
    .forEach(el => el.textContent = t.dismiss);
  document.querySelectorAll('.transaction-subject-title')
    .forEach(el => el.textContent = t.subject);
  document.querySelectorAll('.transaction-collection-title')
    .forEach(el => el.textContent = t.collection);
  document.getElementById("transfer-from-title").textContent = t.transferFrom;
  document.getElementById("transfer-to-title").textContent = t.transferTo;
  document.querySelectorAll('.transaction-tags-title')
    .forEach(el => el.textContent = t.tags);
  document.getElementById("expense-tag-input").placeholder = t.enterTagName;
  document.getElementById("income-tag-input").placeholder = t.enterTagName;
  document.getElementById("transfer-tag-input").placeholder = t.enterTagName;
  document.getElementById("balance-tag-input").placeholder = t.enterTagName;
  document.querySelectorAll('.transaction-merchant-title')
    .forEach(el => el.textContent = t.merchant);
  document.getElementById("expense-merchant-input").placeholder = t.merchant;
  document.getElementById("income-merchant-input").placeholder = t.merchant;
  document.getElementById("transfer-merchant-input").placeholder = t.merchant;
  document.querySelectorAll('.transaction-item-title')
    .forEach(el => el.textContent = t.item);
  document.querySelectorAll('.transaction-notes-title')
    .forEach(el => el.textContent = t.notes);

  // Settings
  document.getElementById("settings-subtitle").textContent = t.settingsSubtitle;
  document.getElementById("settings-entries-label").textContent = t.settingsEntriesLabel;
  document.getElementById("settings-entries-unit").textContent = t.settingsEntriesUnit;
  document.getElementById("settings-days-label").textContent = t.settingsDaysLabel;
  document.getElementById("settings-days-unit").textContent = t.settingsDaysUnit;
  document.getElementById("basic-settings-title").textContent = t.personalSettingsTitle;
  document.getElementById("open-basic-settings").textContent = t.openPersonalSettings;
  document.getElementById("labels-title").textContent = t.labels;
  document.getElementById("manage-expense-categories-btn").textContent = t.manageExpenseCategories;
  document.getElementById("manage-income-categories-btn").textContent = t.manageIncomeCategories;
  document.getElementById("manage-collections-btn").textContent = t.manageCollections;
  document.getElementById("manage-subjects-btn").textContent = t.manageSubjects;
  document.getElementById("households-title").textContent = t.myHouseholdsTitle;
  document.getElementById("manage-household-btn").textContent = t.manageHousehold;
  document.getElementById("about-title").textContent = t.about;
  document.getElementById("open-help").textContent = t.help;
  document.getElementById("help-content").innerHTML = t.helpContent;
  document.getElementById("open-acknowledgements").textContent = t.acknowledgements;
  document.getElementById("acknowledgements-content").innerHTML = t.acknowledgementsContent;
  document.getElementById("open-privacy").textContent = t.privacy;
  document.getElementById("privacy-content").innerHTML = t.privacyContent;

  // Basic settings
  document.getElementById("basic-settings-header").textContent = t.personalSettingsTitle;
  document.querySelectorAll('[id$="-language-title"]').forEach(el => {
    el.textContent = t.language;
  });
  document.querySelectorAll('[id$="-fontsize-title"]').forEach(el => {
    el.textContent = t.fontsizeTitle;
  });
  document.getElementById("theme-color-title").textContent = t.themeColorTitle;
  document.getElementById("change-theme-color-btn").textContent = t.themeColorChange;
  document.getElementById("restore-theme-color-btn").textContent = t.restoreDefault;
  document.getElementById("color-scheme-title").textContent = t.colorSchemeTitle;
  document.getElementById("color-scheme-select").querySelectorAll("option").forEach((opt, i) => {
    opt.textContent = t.colorSchemeOptions[i];
  });
  document.getElementById("home-image-title").textContent = t.homeImageTitle;
  document.getElementById("manage-home-image-btn").textContent = t.manageHomeImage;
  document.getElementById("home-image-instruction").textContent = t.homeImageInstruction;
  document.querySelectorAll('.home-image-row button').forEach(btn => {
    btn.textContent = t.delete;
  });
  document.getElementById("add-home-image-btn").textContent = t.add;
  document.getElementById("save-home-image-btn").textContent = t.save;
  document.getElementById("defaults-title").textContent = t.defaults;
  document.getElementById("manage-defaults-btn").textContent = t.manageDefaults;


  if (token) {
    document.getElementById("login-btn").textContent = t.logout;
  } else {
    document.getElementById("login-btn").textContent = t.loginWithGitHub;
  }

  document.getElementById("delete-account-btn").textContent = t.deleteAccount;

  // Nav
  document.getElementById("nav-home").textContent = t.homeTitle;
  document.getElementById("nav-accounts").textContent = t.navAccounts;
  document.getElementById("nav-transaction").textContent = t.navTransaction;
  document.getElementById("nav-utilities").textContent = t.navUtilities;
  document.getElementById("open-inventory").textContent = currentLang === "zh" ? "库存管理" : "Inventory";
  document.getElementById("nav-settings").textContent = t.settings;

  if (sync) {
    const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
    personalSettings.language = currentLang;
    personalSettings.updatedAt = nextSyncTimestamp(personalSettings.updatedAt ?? 0);
    await saveLocalJsonData("ledger-personal-settings.json", personalSettings);
    queueSyncChange({ syncPersonalSettings: true }, `更改语言：${lang}`, `Changed language: ${lang}`);
  }
}
window.setLanguage = setLanguage;

function isMobileBrowser() {
  return /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function increaseFontsize() {
  adjustFontsize(0.05, true); // increase fontsize
}
window.increaseFontsize = increaseFontsize;

function decreaseFontsize() {
  adjustFontsize(-0.05, true); // decrease fontsize
}
window.decreaseFontsize = decreaseFontsize;

async function adjustFontsize(delta, sync = true) {
  const t = translations[currentLang];

  // Get current value from CSS variable
  const current = getComputedStyle(document.documentElement)
    .getPropertyValue("--font-size")
    .trim();

  // Parse numeric part (assumes rem unit)
  let value = parseFloat(current.replace("rem", ""));
  value = Math.max(0.5, value + delta); // clamp to minimum 0.5rem

  const newSize = value.toFixed(2) + "rem";

  // Apply to CSS variable
  document.documentElement.style.setProperty("--font-size", newSize);

  if (sync) {
    const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
    if (isMobileBrowser()) {
      personalSettings.fontsizeMobile = newSize;
    } else {
      personalSettings.fontsizeDesktop = newSize;
    }
    personalSettings.updatedAt = nextSyncTimestamp(personalSettings.updatedAt ?? 0);
    await saveLocalJsonData("ledger-personal-settings.json", personalSettings);
    queueSyncChange({ syncPersonalSettings: true }, `更改字体大小：${newSize}`, `Changed font size: ${newSize}`);
  }
}

function openColorPicker() {
  const picker = document.getElementById('themeColorPicker');

  let currentColor = getComputedStyle(document.documentElement)
    .getPropertyValue('--primary-base')
    .trim();

  // If it's already hex (#rrggbb), use directly
  if (/^#[0-9A-Fa-f]{6}$/.test(currentColor)) {
    picker.value = currentColor;
  }
  // If it's rgb(...), convert
  else if (currentColor.startsWith('rgb')) {
    picker.value = rgbToHex(currentColor);
  }
  // Fallback
  else {
    picker.value = '#4caf50';
  }

  picker.click(); // open native color palette

  let debounceTimer = null;

  picker.oninput = function () {
    const chosenColor = picker.value;
    applyThemeColor(chosenColor);

    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async () => {
      const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
      personalSettings.themeColor = chosenColor;
      personalSettings.updatedAt = nextSyncTimestamp(personalSettings.updatedAt ?? 0);
      await saveLocalJsonData("ledger-personal-settings.json", personalSettings);
      queueSyncChange({ syncPersonalSettings: true }, `更改主题颜色：${chosenColor}`, `Changed theme color: ${chosenColor}`);
    }, 500); // adjust delay as needed
  };
}
window.openColorPicker = openColorPicker;

function rgbToHex(rgb) {
  const result = rgb.match(/\d+/g);
  if (!result) return "#4caf50";
  return "#" + result.slice(0, 3).map(x =>
    ("0" + Number(x).toString(16)).slice(-2)
  ).join('');
}

async function resetThemeColor() {
  // Define your default color (same as in CSS :root)
  const defaultColor = "#e88b1a";
  applyThemeColor(defaultColor);

  const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
  personalSettings.themeColor = defaultColor;
  personalSettings.updatedAt = nextSyncTimestamp(personalSettings.updatedAt ?? 0);
  await saveLocalJsonData("ledger-personal-settings.json", personalSettings);
  queueSyncChange({ syncPersonalSettings: true }, "重置主题颜色", "Reset theme color");
}
window.resetThemeColor = resetThemeColor;

function applyThemeColor(color) {
  // Update CSS variable
  document.documentElement.style.setProperty('--primary-base', color);

  // Update meta tag only in PC browsers
  if (!isMobileBrowser()) {
    let metaThemeColor = document.querySelector("meta[name=theme-color]");
    if (metaThemeColor) {
      metaThemeColor.setAttribute("content", color);
    } else {
      metaThemeColor = document.createElement("meta");
      metaThemeColor.name = "theme-color";
      metaThemeColor.content = color;
      document.head.appendChild(metaThemeColor);
    }
  }
}

async function toggleHomeImageEditor() {
  const editor = document.getElementById("home-image-panel");

  if (editor.style.display === "none" || editor.style.display === "") {
    editor.style.display = "block";
    await renderHomeImageList();

  } else {
    editor.style.display = "none";
  }
}
window.toggleHomeImageEditor = toggleHomeImageEditor;

async function renderHomeImageList(options = {}) {
  const t = translations[currentLang];

  const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
  let homeImages;
  if ("homeImages" in options) {
    homeImages = options.homeImages;
  } else {
    homeImages = personalSettings.homeImages;
  };

  if (options.add === true) {
    homeImages.push("");
  }

  const list = document.getElementById("home-image-list");
  list.innerHTML = "";

  homeImages.forEach((homeImage, index) => {
    const row = document.createElement("div");
    row.className = "home-image-row";

    const input = document.createElement("input");
    input.type = "url";
    input.value = homeImage;
    input.dataset.originalPath = homeImage.trim();   // ⭐ store original path

    const upload = document.createElement("button");
    upload.type = "button";
    upload.textContent = t.upload || "Upload";

    upload.addEventListener("click", async () => {
      const file = await pickLocalImageFile();
      if (!file) return;

      homeImages[index] = file;      // optional, for in‑memory state
      input.value = file.name;       // show filename
      input._file = file;            // attach File object (not dataset)
    });

    const del = document.createElement("button");
    del.type = "button";
    del.textContent = t.delete;
    del.addEventListener("click", async () => {
      homeImages.splice(index, 1);
      renderHomeImageList({ homeImages });
    });

    row.appendChild(input);
    row.appendChild(upload);
    row.appendChild(del);
    list.appendChild(row);
  });
}

async function pickLocalImageFile() {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";

    input.onchange = () => resolve(input.files[0] || null);
    input.click();
  });
}

function addHomeImageRow() {
  renderHomeImageList({ add: true });
}
window.addHomeImageRow = addHomeImageRow;

async function saveFolderImages(folderName, inputs) {
  const newPaths = [];

  for (const input of inputs) {
    const fileObj = input._file || null;
    const rawValue = input.value.trim();

    // Skip empty rows
    if (!fileObj && !rawValue) continue;

    // Case 1 — user uploaded a new file
    if (fileObj instanceof File) {
      const filename = fileObj.name;
      const localPath = await saveFileToOPFS(folderName, fileObj, filename);
      newPaths.push(localPath); // always OPFS path
      continue;
    }

    // Case 2 — existing OPFS path
    if (rawValue.startsWith(`opfs://${folderName}/`)) {
      newPaths.push(rawValue);
      continue;
    }

    // Case 3 — existing GitHub path (convert → OPFS path)
    if (rawValue.startsWith(`${folderName}/`)) {
      const filename = rawValue.split("/").pop();
      newPaths.push(`opfs://${folderName}/${filename}`);
      continue;
    }

    // Case 4 — external URL (keep as-is)
    if (/^https?:\/\//.test(rawValue)) {
      newPaths.push(rawValue);
      continue;
    }

    // Unknown format → ignore
  }

  // Cleanup OPFS folder (remove files not referenced)
  await cleanupLocalFolder(folderName, newPaths);

  return newPaths;
}

async function saveHomeImages() {
  const inputs = document.querySelectorAll("#home-image-list input[type='url']");
  const newPaths = await saveFolderImages("homeImages", inputs);

  const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);

  personalSettings.homeImages = newPaths;
  personalSettings.updatedAt = nextSyncTimestamp(personalSettings.updatedAt ?? 0);
  await saveLocalJsonData("ledger-personal-settings.json", personalSettings);
  queueSyncChange({ syncPersonalSettings: true }, "更新首页图片", "Updated home images");

  displayHomeImage();
}
window.saveHomeImages = saveHomeImages;

async function saveIcons() {
  const inputs = document.querySelectorAll("#icon-list input[type='url']");
  const newPaths = await saveFolderImages("icons", inputs);

  personalSettings.icons = newPaths;
  await saveLocalJsonData("ledger-personal-settings.json", personalSettings);
}

async function readOPFSAsBlobURL(opfsPath) {
  const root = await navigator.storage.getDirectory();
  const parts = opfsPath.replace("opfs://", "").split("/");
  let dir = root;

  for (let i = 0; i < parts.length - 1; i++) {
    dir = await dir.getDirectoryHandle(parts[i]);
  }

  const fileHandle = await dir.getFileHandle(parts.at(-1));
  const file = await fileHandle.getFile();
  return URL.createObjectURL(file);
}

async function displayHomeImage() {
  const personal = await loadLocalJsonData("ledger-personal-settings.json", null);
  const images = personal?.homeImages || [];

  const img = document.getElementById("home-image");
  const imageWrapper = img.closest(".home-image-wrapper");
  imageWrapper.classList.remove("has-home-image");

  if (!Array.isArray(images) || images.length === 0) {
    img.style.display = "none";
    imageWrapper.classList.remove("has-home-image");
    return;
  }

  const randomIndex = Math.floor(Math.random() * images.length);
  const randomPath = images[randomIndex].trim();

  if (!randomPath) {
    img.style.display = "none";
    imageWrapper.classList.remove("has-home-image");
    return;
  }

  // Determine final URL (external or OPFS)
  let finalUrl = randomPath;

  if (randomPath.startsWith("opfs://")) {
    finalUrl = await readOPFSAsBlobURL(randomPath);
  }

  // Preload before showing
  const preloader = new Image();

  preloader.onload = () => {
    img.src = finalUrl;
    img.style.display = "block";
    imageWrapper.classList.add("has-home-image");
  };

  preloader.onerror = () => {
    img.style.display = "none";
    imageWrapper.classList.remove("has-home-image");
  };

  preloader.src = finalUrl;
}

async function getFilteredEntries({
  dateFrom = null,
  dateTo = null,
  types = null,
  collections = null,
  accounts = null,
  tags = null,
  notesKeyword = null,
} = {}) {
  const repoIds = Object.keys(localLedgerDataMap);
  let allEntries = [];

  let from = dateFrom ? dateFrom + " 00:00:00" : null;
  let to = dateTo ? dateTo + " 23:59:59" : null;
  if (from) from = new Date(from.replace(" ", "T")).getTime();
  if (to) to = new Date(to.replace(" ", "T")).getTime();

  // ------------------------------------------------------------
  // Load entries from each repo's local JSON data
  // ------------------------------------------------------------
  for (const rid of repoIds) {
    const entries = localLedgerDataMap[rid];
    if (!entries) continue;

    for (const entry of Object.values(entries)) {
      try {
        allEntries.push(entry);
      } catch (e) {
        console.warn("Invalid entry in localLedgerDataMap", e);
      }
    }
  }

  // ------------------------------------------------------------
  // Apply filters
  // ------------------------------------------------------------
  return allEntries.filter(e => {
    const t = new Date(e.transactionTime.replace(" ", "T")).getTime();

    if (from && t < from) return false;

    if (to && t > to) return false;

    if (types && !types.includes(e.type)) return false;

    if (collections && e.collection && !collections.includes(e.collection)) return false;

    if (accounts) {
      const matches = e.type === "transfer"
        ? accounts.includes(e.fromAccount) || accounts.includes(e.toAccount)
        : accounts.includes(e.account);
      if (!matches) return false;
    }

    if (tags && !tags.every(t => e.tags?.includes(t))) return false;

    if (notesKeyword) {
      const notes = e.notes || "";
      if (!notes.toLowerCase().includes(notesKeyword.toLowerCase())) return false;
    }

    return true;
  });
}

function summarizeIncomeExpense(entries) {
  let income = 0;
  let expense = 0;

  if (Array.isArray(entries)) {
    for (const e of entries) {
      if (e.type === "income") {
        income += Number(e.amount) || 0;
      }
      if (e.type === "expense") {
        expense += Number(e.amount) || 0;
      }
    }
  }

  return { income, expense };
}

  function updateExchangeRateToggle() {
    const button = document.getElementById("exchange-rate-toggle");
    const expanded = !document.getElementById("exchange-rate-list").hidden;
    button.setAttribute("aria-expanded", String(expanded));
    button.textContent = currentLang === "zh"
      ? (expanded ? "收起汇率" : "查看当前汇率")
      : (expanded ? "Hide rates" : "Show current rates");
  }

  function updateExchangeRateStatus() {
    const label = document.getElementById("base-currency-label");
    const status = document.getElementById("exchange-rate-status");
    const list = document.getElementById("exchange-rate-list");
    const cached = exchangeRateCache[baseCurrency];
    const zh = currentLang === "zh";
    label.textContent = zh ? "本位币" : "Base currency";
    document.querySelectorAll(".currency-select option").forEach(option => {
      option.textContent = formatCurrencyLabel(option.value);
    });
    updateExchangeRateToggle();
    list.replaceChildren();
    const rates = Object.entries(cached?.rates || {})
      .filter(([code, rate]) => /^[A-Z]{3}$/.test(code) && code !== baseCurrency && Number.isFinite(rate) && rate > 0)
      .sort(([a], [b]) => a.localeCompare(b));
    if (!cached || !rates.length) {
      status.textContent = zh
        ? "暂无本地汇率。联网后会尝试获取；没有相应汇率时无法换算。"
        : "No local rates yet. The app will try to fetch them online; conversion requires the relevant rates.";
      return;
    }
    const fetched = Number.isFinite(cached.fetchedAt)
      ? new Intl.DateTimeFormat(zh ? "zh-CN" : "en-US", { dateStyle: "medium", timeStyle: "short" }).format(cached.fetchedAt)
      : (zh ? "未知" : "Unknown");
    status.textContent = zh
      ? `Frankfurter 参考汇率 · 获取于 ${fetched}`
      : `Frankfurter reference rates · Fetched ${fetched}`;
    const heading = document.createElement("div");
    heading.className = "exchange-rate-heading";
    heading.textContent = `1 ${currencyNames[currentLang].of(baseCurrency)} =`;
    list.appendChild(heading);
    const formatter = new Intl.NumberFormat(zh ? "zh-CN" : "en-US", { maximumSignificantDigits: 12 });
    for (const [code, rate] of rates) {
      const item = document.createElement("div");
      item.className = "exchange-rate-item";
      item.textContent = `${formatter.format(rate)} ${currencyNames[currentLang].of(code)}`;
      list.appendChild(item);
    }
  }

  async function getExchangeRates(currency) {
    const cached = exchangeRateCache[currency];
    if (cached && Date.now() - cached.fetchedAt < 86400000) return cached;
    if (exchangeRateRequest?.currency === currency) return exchangeRateRequest.promise;
    const promise = (async () => {
      try {
        const response = await fetch(`https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(currency)}`, {
          signal: AbortSignal.timeout(8000)
        });
        if (!response.ok) throw new Error(`Exchange rate HTTP ${response.status}`);
        const data = await response.json();
        if (data.base !== currency || !/^\d{4}-\d{2}-\d{2}$/.test(data.date) ||
            !data.rates || typeof data.rates !== "object") throw new Error("Invalid exchange rate response");
        const rates = Object.fromEntries(Object.entries(data.rates).filter(([, rate]) => Number.isFinite(rate) && rate > 0));
        if (!Object.keys(rates).length) throw new Error("Exchange rate response has no valid rates");
        const result = { date: data.date, fetchedAt: Date.now(), rates };
        const write = exchangeRateWriteQueue.then(async () => {
          const next = { ...exchangeRateCache, [currency]: result };
          await saveLocalJsonData("exchange-rates.json", next);
          exchangeRateCache = next;
        });
        exchangeRateWriteQueue = write.catch(error => {
          console.warn("Failed to save exchange rates locally", error);
        });
        await write;
        updateExchangeRateStatus();
        return result;
      } catch (error) {
        console.warn("Exchange rates unavailable; using cached rates if present", error);
        return cached || null;
      }
    })();
    exchangeRateRequest = { currency, promise };
    try { return await promise; }
    finally {
      if (exchangeRateRequest?.promise === promise) exchangeRateRequest = null;
    }
  }

  async function convertCurrencyTotals(totals, currency) {
    const missing = [...totals.keys()].filter(code => !code || !/^[A-Z]{3}$/.test(code));
    const foreign = [...totals.keys()].filter(code => code && code !== currency);
    const rates = foreign.length ? await getExchangeRates(currency) : null;
    let total = 0;
    for (const [code, amount] of totals) {
      if (!Number.isFinite(amount)) { missing.push(code || "?"); continue; }
      if (code === currency) total += amount;
      else if (rates?.rates[code]) total += amount / rates.rates[code];
      else missing.push(code || "?");
    }
    return { total, missing: [...new Set(missing)], date: rates?.date };
  }

function formatDateLocalized(dateStr, showYear = true) {
  if (!dateStr) return "";

  const [y, m, d] = dateStr.split("-").map(Number);
  const date = makeLocalDate(y, m, d);

  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();

  if (currentLang === "zh") {
    return showYear
      ? `${year}年${String(month).padStart(2, "0")}月${String(day).padStart(2, "0")}日`
      : `${String(month).padStart(2, "0")}月${String(day).padStart(2, "0")}日`;
  }

  return showYear
    ? `${monthNames.en[date.getMonth()].slice(0, 3)} ${String(day).padStart(2, "0")}, ${year}`
    : `${monthNames.en[date.getMonth()].slice(0, 3)} ${String(day).padStart(2, "0")}`;
}

function getDateRange(type) {
  // --- YYYY-MM-DD formatter for filtering ---
  function formatDate(d) {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  // --- Build localized date range text ---
  function buildDateRangeText(dateFrom, dateTo, showYear) {
    const f = (d, forceYear = false) => formatDateLocalized(d, forceYear || showYear);

    // No dates
    if (!dateFrom && !dateTo)
      return currentLang === "zh" ? "全部时间" : "All time";

    // Only dateTo
    if (!dateFrom && dateTo)
      return currentLang === "zh" ? `${f(dateTo)} 之前` : `Before ${f(dateTo)}`;

    // Only dateFrom
    if (dateFrom && !dateTo)
      return currentLang === "zh" ? `${f(dateFrom)} 之后` : `After ${f(dateFrom)}`;

    // Both dates exist
    const y1 = new Date(dateFrom).getFullYear();
    const y2 = new Date(dateTo).getFullYear();

    // If same year → show year only once
    if (y1 === y2 && !showYear) {
      if (currentLang === "zh") {
        // Chinese: show year only on the first date
        const f1 = formatDateLocalized(dateFrom, true);   // include year
        const f2 = formatDateLocalized(dateTo, false);    // hide year
        return `${f1} - ${f2}`;
      } else {
        // English: show year only on the second date
        const f1 = formatDateLocalized(dateFrom, false);  // hide year
        const f2 = formatDateLocalized(dateTo, true);     // include year
        return `${f1} - ${f2}`;
      }
    }

    // Different years → show both
    return `${f(dateFrom)} - ${f(dateTo)}`;
  }

  // --- Date calculations ---
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  // --- Week (Sunday start) ---
  const startOfWeek = new Date(today.getFullYear(), today.getMonth(), today.getDate() - today.getDay());
  const endOfWeek = new Date(startOfWeek.getFullYear(), startOfWeek.getMonth(), startOfWeek.getDate() + 6);

  // --- Month ---
  const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const endOfMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0);

  // --- Last Month ---
  const startOfLastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const endOfLastMonth = new Date(today.getFullYear(), today.getMonth(), 0);

  // --- Quarter ---
  const quarter = Math.floor(today.getMonth() / 3);
  const startOfQuarter = new Date(today.getFullYear(), quarter * 3, 1);
  const endOfQuarter = new Date(today.getFullYear(), quarter * 3 + 3, 0);

  // --- Last Quarter ---
  const startOfLastQuarter = new Date(today.getFullYear(), (quarter - 1) * 3, 1);
  const endOfLastQuarter = new Date(today.getFullYear(), quarter * 3, 0);

  // --- Year ---
  const startOfYear = new Date(today.getFullYear(), 0, 1);
  const endOfYear = new Date(today.getFullYear(), 11, 31);

  // --- Last Year ---
  const startOfLastYear = new Date(today.getFullYear() - 1, 0, 1);
  const endOfLastYear = new Date(today.getFullYear() - 1, 11, 31);

  // --- Helper to finalize output ---
  function pack(from, to, showYear = false) {
    const dateFrom = from ? formatDate(from) : null;
    const dateTo = to ? formatDate(to) : null;
    return {
      dateFrom,
      dateTo,
      dateRangeStr: buildDateRangeText(dateFrom, dateTo, showYear)
    };
  }

  // --- Switch logic ---
  switch (type) {
    case "today": return pack(today, today);
    case "upToToday": return pack(null, today);
    case "upcoming": {
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);
      const range = pack(tomorrow, null, true);
      const formatted = formatDateLocalized(range.dateFrom, true);
      range.dateRangeStr = currentLang === "zh" ? "从明天起" : `From ${formatted}`;
      return range;
    }
    case "yesterday": const y = new Date(today); y.setDate(y.getDate() - 1); return pack(y, y);
    case "last7": const d7 = new Date(today); d7.setDate(today.getDate() - 6); return pack(d7, today);
    case "last30": const d30 = new Date(today); d30.setDate(today.getDate() - 29); return pack(d30, today);
    case "thisWeek": return pack(startOfWeek, endOfWeek);
    case "lastWeek": const lwS = new Date(startOfWeek); lwS.setDate(lwS.getDate() - 7);
      const lwE = new Date(endOfWeek); lwE.setDate(lwE.getDate() - 7);
      return pack(lwS, lwE);
    case "thisMonth": return pack(startOfMonth, endOfMonth);
    case "lastMonth": return pack(startOfLastMonth, endOfLastMonth);
    case "thisQuarter": return pack(startOfQuarter, endOfQuarter);
    case "lastQuarter": return pack(startOfLastQuarter, endOfLastQuarter);

    // Long ranges → show year
    case "thisYear": return pack(startOfYear, endOfYear, true);
    case "lastYear": return pack(startOfLastYear, endOfLastYear, true);

    default: return pack(null, null, true);
  }
}

function getFormattedAmount(number) {
  // display a string for a locale formatted number, with two decimals
  return number.toLocaleString(currentLang, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })
}

function getCurrencyAmountParts(amount, currency) {
  const symbols = { CNY: "CN¥", USD: "US$", CAD: "C$", HKD: "HK$", JPY: "JP¥", EUR: "€" };
  const symbol = Object.prototype.hasOwnProperty.call(symbols, currency) ? symbols[currency] : null;
  const prefix = currency === baseCurrency ? "" : (symbol || (/^[A-Z]{3}$/.test(currency || "") ? currency : "?"));
  if (amount === "" || amount == null || !Number.isFinite(Number(amount))) return { sign: "", prefix, number: "?" };
  const value = Number(amount);
  return { sign: value < 0 ? "-" : "", prefix, number: getFormattedAmount(Math.abs(value)) };
}

function formatCurrencyAmount(amount, currency) {
  const { sign, prefix, number } = getCurrencyAmountParts(amount, currency);
  return (prefix ? prefix + " " : "") + sign + number;
}

function renderCurrencyAmount(amount, currency) {
  const { sign, prefix, number } = getCurrencyAmountParts(amount, currency);
  return (prefix ? `<span class="currency-prefix">${prefix}</span> ` : "") + sign + number;
}

function renderOverviewDateRange(element, filters) {
  const from = /^(\d{4})-(\d{2})-(\d{2})$/.exec(filters.dateFrom || "");
  const to = /^(\d{4})-(\d{2})-(\d{2})$/.exec(filters.dateTo || "");
  if (!from || !to || Number(from[2]) < 1 || Number(from[2]) > 12 ||
      Number(to[2]) < 1 || Number(to[2]) > 12) {
    element.textContent = filters.dateRangeStr;
    return;
  }

  const appendDate = (date, isStart) => {
    const line = document.createElement("span");
    line.className = "kanban-date-line";
    line.textContent = formatDateLocalized(date) + (isStart ? " –" : "");
    element.appendChild(line);
  };

  element.replaceChildren();
  const isRange = filters.dateFrom !== filters.dateTo;
  appendDate(filters.dateFrom, isRange);
  if (isRange) {
    appendDate(filters.dateTo, false);
  }
}

let kanbanLayoutFrame = 0;
function scheduleKanbanLayout() {
  if (kanbanLayoutFrame) return;
  kanbanLayoutFrame = requestAnimationFrame(() => {
    kanbanLayoutFrame = 0;
    const list = document.getElementById("home-kanban-list");
    const contents = [...list.querySelectorAll(".kanban-tile-content")];
    if (!contents.length || contents.some(content => !content.getBoundingClientRect().width)) return;

    let normalFits = true;
    let compactFits = true;
    for (const content of contents) {
      const date = content.querySelector(".kanban-sub").cloneNode(true);
      const metrics = content.querySelector(".kanban-tile-metrics").cloneNode(true);
      date.style.cssText = "position:fixed;left:-10000px;top:0;visibility:hidden;flex:none;width:max-content;min-width:0;max-width:none;white-space:nowrap;font-size:calc(var(--font-size) * 0.9)";
      metrics.style.cssText = "position:fixed;left:-10000px;top:0;visibility:hidden;flex:none;width:max-content;min-width:0;max-width:none;grid-template-columns:max-content max-content";
      content.append(date, metrics);
      const width = content.getBoundingClientRect().width;
      const gap = parseFloat(getComputedStyle(content).columnGap);
      const metricsWidth = metrics.getBoundingClientRect().width;
      normalFits &&= date.getBoundingClientRect().width + gap + metricsWidth <= width;
      date.style.fontSize = "calc(var(--font-size) * 0.8)";
      compactFits &&= date.getBoundingClientRect().width + gap + metricsWidth <= width;
      date.remove();
      metrics.remove();
    }
    list.classList.toggle("overview-compact-dates", !normalFits && compactFits);
    list.classList.toggle("overview-wrapped", !compactFits);
  });
}

const kanbanLayoutObserver = new ResizeObserver(scheduleKanbanLayout);
document.fonts.ready.then(scheduleKanbanLayout);
document.fonts.addEventListener("loadingdone", scheduleKanbanLayout);

function getKanbanOrder(settings) {
  const defaultOrder = [0, 3, 1, 2];
  if (settings?.kanbanOrder == null) return defaultOrder;
  const order = settings.kanbanOrder;
  if (Array.isArray(order) && order.length === defaultOrder.length &&
      new Set(order).size === defaultOrder.length && order.every(index => defaultOrder.includes(index))) return order;
  console.warn("Invalid saved kanban order", order);
  return defaultOrder;
}

async function reorderKanbanCards(source, target, position) {
  const settings = await loadLocalJsonData("ledger-personal-settings.json", null);
  if (!settings) throw new Error(currentLang === "zh" ? "无法读取个人设置。" : "Personal settings are unavailable.");
  const order = [...getKanbanOrder(settings)];
  const sourceIndex = Number(source.dataset.kanbanIndex);
  const targetIndex = Number(target.dataset.kanbanIndex);
  order.splice(order.indexOf(sourceIndex), 1);
  order.splice(order.indexOf(targetIndex) + (position === "after" ? 1 : 0), 0, sourceIndex);
  settings.kanbanOrder = order;
  settings.updatedAt = Math.max(Date.now(), (settings.updatedAt || 0) + 1);
  await saveLocalJsonData("ledger-personal-settings.json", settings);
  queueSyncChange({ syncPersonalSettings: true }, "调整首页看板顺序", "Reordered home overview cards");
  const synced = await loadLocalJsonData("ledger-personal-settings.json", null);
  if (JSON.stringify(synced?.kanbanOrder) !== JSON.stringify(order)) {
    throw new Error(currentLang === "zh" ? "同步覆盖了看板顺序，请检查同步状态。" : "Sync overwrote the overview order. Check sync status.");
  }
  const list = document.getElementById("home-kanban-list");
  for (const index of order) {
    const row = list.querySelector(`.kanban-row[data-kanban-index="${index}"]`);
    if (row) list.appendChild(row);
  }
}

async function updateKanbanRow(title, kanbanIndex, filters) {
  const t = translations[currentLang];

  // apply filters to all entries
  let filteredEntries = await getFilteredEntries(filters);

  const currency = baseCurrency;
  const totals = { income: new Map(), expense: new Map() };
  for (const entry of filteredEntries) {
    if (!totals[entry.type]) continue;
    const amount = entry.amount === "" || entry.amount == null ? NaN : Number(entry.amount);
    totals[entry.type].set(entry.currency, (totals[entry.type].get(entry.currency) ?? 0) + amount);
  }
  const [incomeResult, expenseResult] = await Promise.all([
    convertCurrencyTotals(totals.income, currency),
    convertCurrencyTotals(totals.expense, currency)
  ]);
  if (currency !== baseCurrency) return;
  const missing = [...new Set([...incomeResult.missing, ...expenseResult.missing])];
  const unavailable = missing.length > 0;
  const income = incomeResult.total;
  const expense = expenseResult.total;
  const net = income - expense;
  const warning = unavailable
    ? (currentLang === "zh" ? `无法换算：${missing.join(", ")}` : `Cannot convert: ${missing.join(", ")}`)
    : `${currency}${incomeResult.date || expenseResult.date ? ` · ${incomeResult.date || expenseResult.date}` : ""}`;

  if (kanbanIndex == 1) {
    const monthIndex = new Date().getMonth();

    const monthText =
      currentLang === "zh"
        ? `${monthNames.zh[monthIndex]} · 结余`
        : `${monthNames.en[monthIndex]} · Balance`;

    document.getElementById("home-month").textContent = monthText;
    document.getElementById("home-balance").textContent = unavailable ? "—" : getFormattedAmount(net);
    document.getElementById("home-balance").title = warning;

    const summaryEl = document.getElementById("home-summary");

    if (currentLang === "zh") {
      summaryEl.textContent = unavailable ? warning : `本月收入 ${getFormattedAmount(income)} | 本月支出 ${getFormattedAmount(expense)}`;
    } else {
      summaryEl.textContent = unavailable ? warning : `Income ${getFormattedAmount(income)} | Expense ${getFormattedAmount(expense)}`;
    }
  }

  const dateRangeStr = filters.dateRangeStr;

  const displayTitle = title === "presetToday"
    ? (currentLang === "zh" ? "今天" : "Today")
    : title === "presetUpcoming"
      ? (currentLang === "zh" ? "未来账单" : "Future")
      : title;
  const formattedIncome = unavailable ? "—" : getFormattedAmount(income);
  const formattedExpense = unavailable ? "—" : getFormattedAmount(expense);
  document.getElementById("home-overview-title").textContent =
    currentLang === "zh" ? "账目概览" : "Ledger overview";

  // create kanban div
  const list = document.getElementById("home-kanban-list");
  if (!list) return;

  // Try to find existing row 
  let row = list.querySelector(`.kanban-row[data-kanban-index="${kanbanIndex}"]`);
  if (!row) {
    row = document.createElement("div");
    row.className = "kanban-row";
    row.dataset.kanbanIndex = kanbanIndex;
    attachCardSorting(row, {
      list,
      selector: ".kanban-row",
      getHighlight: () => null,
      onDrop: (target, position) => reorderKanbanCards(row, target, position)
    });
  }
  const kanbanOrder = getKanbanOrder(await loadLocalJsonData("ledger-personal-settings.json", null));
  const order = kanbanOrder.indexOf(kanbanIndex);
  const next = [...list.querySelectorAll(".kanban-row")].find(item =>
    item !== row && kanbanOrder.indexOf(Number(item.dataset.kanbanIndex)) > order);
  list.insertBefore(row, next || null);

  row.querySelectorAll(".kanban-tile-content, .kanban-sub, .kanban-tile-metrics")
    .forEach(element => kanbanLayoutObserver.unobserve(element));
  row.innerHTML = `
    <div class="kanban-title">${displayTitle}</div>
    <div class="kanban-tile-content">
      <div class="kanban-sub"></div>
      <div class="kanban-tile-metrics">
        <div class="kanban-income"><span>${t.income}</span><strong>${formattedIncome}</strong></div>
        <div class="kanban-expense"><span>${t.expense}</span><strong>${formattedExpense}</strong></div>
      </div>
    </div>
  `;
  if (unavailable) {
    const notice = document.createElement("div");
    notice.className = "kanban-conversion-warning";
    notice.textContent = warning;
    row.insertBefore(notice, row.querySelector(".kanban-tile-content"));
  }
  renderOverviewDateRange(row.querySelector(".kanban-sub"), filters);
  row.querySelectorAll(".kanban-tile-content, .kanban-sub, .kanban-tile-metrics")
    .forEach(element => kanbanLayoutObserver.observe(element));
  kanbanLayoutObserver.observe(list);
  scheduleKanbanLayout();
  row.setAttribute("role", "button");
  row.title = warning;
  row.tabIndex = 0;
  row.setAttribute(
    "aria-label",
    `${displayTitle}, ${dateRangeStr}, ${t.income} ${formattedIncome}, ${t.expense} ${formattedExpense}`
  );

  row.onclick = async () => {
    const activeFilters = kanbanIndex === 3 ? getDateRange("upcoming") : filters;
    await showPage("filtered-entries", title === "presetUpcoming" ? displayTitle : title, {
      kanbanIndex: kanbanIndex, filters: activeFilters, dateRangeStr: activeFilters.dateRangeStr
    });
  };
  row.onkeydown = event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      row.click();
    }
  };
}

let kanbanEntryGrouping = { kanbanIndex: null, mode: "month", collapsed: new Set() };

function showFilteredEntries(entries, { today = false, upcoming = false } = {}) {
  const page = document.getElementById("filtered-entries-page");
  const scroll = page.querySelector(".scroll");

  scroll.onscroll = null;
  scroll.replaceChildren();
  if (today && !entries.some(entry => entry.transactionTime?.startsWith(getTodayYYYYMMDD()))) {
    const empty = document.createElement("div");
    empty.className = "fe-empty";
    const message = document.createElement("span");
    message.textContent = currentLang === "zh" ? "今天还没有记账哦" : "No entries today";
    const button = document.createElement("button");
    button.id = "go-create-btn";
    button.className = "fe-create-btn";
    button.textContent = currentLang === "zh" ? "去记一笔吧 >" : "Create one >";
    empty.append(message, button);
    scroll.appendChild(empty);
  }
  renderGroupedEntryList({
    container: scroll,
    entries: [...entries].sort((a, b) => upcoming
      ? String(a.transactionTime || "").localeCompare(String(b.transactionTime || ""))
      : String(b.transactionTime || "").localeCompare(String(a.transactionTime || ""))),
    getEntryFlow: entry => {
      if (entry.type !== "income" && entry.type !== "expense") return null;
      const raw = entry.amount;
      const amount = raw === "" || raw == null ? NaN : Number(raw);
      return {
        inflows: new Map(entry.type === "income" ? [[entry.currency, amount]] : []),
        outflows: new Map(entry.type === "expense" ? [[entry.currency, amount]] : [])
      };
    },
    invalid: false,
    currency: baseCurrency,
    state: kanbanEntryGrouping,
    showGrouping: !today
  });
}

function getEnglishOrdinal(n) {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return "th"; // 11th, 12th, 13th

  switch (n % 10) {
    case 1: return "st";
    case 2: return "nd";
    case 3: return "rd";
    default: return "th";
  }
}

function renderEntryGroup(day, entries) {
  const isToday = day === getTodayYYYYMMDD();
  const d = new Date(day + "T00:00:00");

  const weekday = d.toLocaleDateString(currentLang === "zh" ? "zh-CN" : "en-US", {
    weekday: "long"
  });

  const monthYear = d.toLocaleDateString(currentLang === "zh" ? "zh-CN" : "en-US", {
    month: "long",
    year: "numeric"
  });

  const dayNumber = d.getDate();
  const dayDisplay =
    currentLang === "zh"
      ? `${dayNumber}日`
      : `${dayNumber}${getEnglishOrdinal(dayNumber)}`;

  const dateHeader = isToday
    ? `
      <div class="fe-date-header">
        <div class="fe-date-big">${currentLang === "zh" ? "今天" : "Today"}</div>
        <div class="fe-date-sub">${weekday}</div>
      </div>
    `
    : `
      <div class="fe-date-header">
        <div class="fe-date-big">${dayDisplay}</div>
        <div class="fe-date-sub">${monthYear} · ${weekday}</div>
      </div>
    `;

  let html = `<div class="fe-date-group">${dateHeader}`;

  entries.forEach((e, i) => {
    html += renderEntryByType(e);

    // Add <hr> between entries, but not after the last one 
    if (i < entries.length - 1) {
      html += `<hr>`;
    }
  });

  if (!isToday) html += `<hr class="hr-wide">`;

  html += `</div>`;
  return html;
}

function renderEntryByType(e) {
  let t = translations[currentLang];

  const repoId = e.repoId;

  const [hh, mm] = e.transactionTime.split(" ")[1].split(":"); // do not display seconds
  const time = `${hh}:${mm}`;
  const account = e.account || e.fromAccount || e.toAccount || "";
  const subject = e.subject || "";
  const collection = e.collection || "";
  const items = e.items || [];
  const notes = e.notes || "";
  const merchant = e.merchant || "";

  const tagStr = (e.tags && e.tags.length > 0)
    ? e.tags.map(t => `#${t}`).join(" ")
    : "";

  // --- Income / Expense ---
  if (e.type === "income" || e.type === "expense") {
    const { primaryIcon, secondaryIcon } = getCategoryIcon(
      repoId,
      e.type,
      e.primaryCategory,
      e.secondaryCategory
    );

    return `
      <div class="fe-entry-block" data-entry-id="${e.entryId}" data-repo-id="${e.repoId}" data-entry-type="${e.type}">
        
        <div class="fe-entry-content">
          <div class="fe-entry-main">
            <div class="fe-entry-title-row">
              <span class="cat-part">
                <span class="icon selected">${secondaryIcon}</span>
                <span class="cat-label">${e.secondaryCategory}</span>
              </span>
              <div class="fe-entry-amount-right ${e.type}">
                ${renderCurrencyAmount(e.amount, e.currency)}
              </div>
            </div>
            ${renderEntryDetails(merchant, items, notes)}
            <div class="fe-entry-meta">${tagStr ? tagStr : ""}</div>
            <div class="fe-entry-meta">${time} · ${account} · ${subject} · ${collection}</div>
          </div>
        </div>

        <div class="fe-entry-actions">
          <button class="duplicate-btn">${t.duplicate}</button>  
          <button class="edit-btn">${t.edit}</button>
          <button class="delete-btn">${t.delete}</button>
        </div>

      </div>
    `;
  }

  // --- Transfer ---
  if (e.type === "transfer") {
    return `
      <div class="fe-entry-block" data-entry-id="${e.entryId}" data-repo-id="${e.repoId}" data-entry-type="${e.type}">
        
        <div class="fe-entry-content">
          <div class="fe-entry-main">
            <div class="fe-entry-title-row">
              <span class="cat-part">
                <span class="icon selected">🔁</span>
                <span class="cat-label">${e.fromAccount} → ${e.toAccount}</span>
              </span>
              <div class="fe-entry-amount-right">
                ${renderCurrencyAmount(e.amount, e.fromCurrency)}
              </div>
            </div>
            ${renderEntryDetails(merchant, items, notes)}
            <div class="fe-entry-meta">${time}</div>
          </div>
        </div>

        <div class="fe-entry-actions">
          <button class="duplicate-btn">${t.duplicate}</button>
          <button class="edit-btn">${t.edit}</button>
          <button class="delete-btn">${t.delete}</button>
        </div>

      </div>
    `;
  }

  // --- Balance ---
  if (e.type === "balance") {
    return `
      <div class="fe-entry-block" data-entry-id="${e.entryId}" data-repo-id="${e.repoId}" data-entry-type="${e.type}">
        
        <div class="fe-entry-content">
          <div class="fe-entry-main">
            <div class="fe-entry-title-row">
              <span class="cat-part">
                <span class="icon selected">📊</span>
                <span class="cat-label">${currentLang === "zh" ? "余额变更" : "Balance Set"}</span>
              </span>
              <div class="fe-entry-amount-right">
                ${renderCurrencyAmount(e.amount, e.currency)}
              </div>
            </div>
            ${renderEntryDetails(merchant, items, notes)}
            <div class="fe-entry-meta">${time}</div>
          </div>
        </div>

        <div class="fe-entry-actions">
          <button class="duplicate-btn">${t.duplicate}</button>
          <button class="edit-btn">${t.edit}</button>
          <button class="delete-btn">${t.delete}</button>
        </div>

      </div>
    `;
  }

  return "";
}

function renderEntryItemLine(item) {
  return [item.name, item.unitPrice ?? item.unit_price, item.price ?? item.item_total]
    .filter(value => value != null && String(value).trim() !== "")
    .map(value => String(value).trim())
    .join(" ");
}

function renderEntryDetails(merchant, items, notes) {
  const lines = [];
  if (typeof merchant === "string" && merchant.trim()) lines.push(merchant.trim());
  if (Array.isArray(items)) {
    for (const item of items) {
      if (!item) continue;
      const line = renderEntryItemLine(item);
      if (line) lines.push(line);
    }
  }
  if (typeof notes === "string" && notes.trim()) lines.push(notes.trim());
  if (!lines.length) return "";

  const content = document.createElement("div");
  content.className = "fe-notes-text";
  content.textContent = lines.join("\n");
  return content.outerHTML;
}

function getCategoryIcon(repoId, type, primary, secondary) {
  const settings = settingsMap[repoId];   // ledger settings for this repo

  if (!settings) {
    return { primaryIcon: "", secondaryIcon: "" };
  }

  const dict = settings[`${type}-categories`];
  if (!Array.isArray(dict)) {
    return { primaryIcon: "", secondaryIcon: "" };
  }

  const primaryObj = dict.find(c => c.primary === primary);
  if (!primaryObj) {
    return { primaryIcon: "", secondaryIcon: "" };
  }

  const primaryIcon = primaryObj.icon || "";

  let secondaryIcon = "";
  if (secondary && Array.isArray(primaryObj.secondaries)) {
    const secondaryObj = primaryObj.secondaries.find(s => s.name === secondary);
    secondaryIcon = secondaryObj?.icon || "";
  }

  return { primaryIcon, secondaryIcon };
}

function getTodayYYYYMMDD() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// --- Color Scheme ---
async function setColorScheme(scheme, sync = true) {
  const t = translations[currentLang];

  if (scheme === "alt") {
    document.documentElement.classList.add("alt-scheme");
  } else {
    document.documentElement.classList.remove("alt-scheme");
  }

  if (sync) {
    const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
    personalSettings.colorScheme = scheme;
    personalSettings.updatedAt = nextSyncTimestamp(personalSettings.updatedAt ?? 0);
    await saveLocalJsonData("ledger-personal-settings.json", personalSettings);
    queueSyncChange({ syncPersonalSettings: true }, `更改配色方案：${scheme}`, `Changed color scheme: ${scheme}`);
  }
}
window.setColorScheme = setColorScheme;

document.getElementById("manage-household-btn").onclick = () => {
  const notes = document.getElementById("manage-household-notes");
  const isVisible = notes.style.display === "block";

  if (isVisible) {
    notes.style.display = "none"; // toggle off
  } else {
    notes.style.display = "block"; // toggle on
  }
};

async function deleteAccount(mode) { // mode = "account" (delete all) or mode = "data" (delete just data)
  const message = currentLang === "en"
    ? mode === "account"
      ? "This action cannot be undone.\n\nThe system will delete all local data, all ledger data inside GitHub repositories you own, and your personal settings stored in GitHub. (Note: You cannot delete data in repositories created by others and shared with you.)"
      : "This action cannot be undone.\n\nThe system will delete all ledger data inside GitHub repositories you own and all local ledger data. Your personal settings will NOT be deleted."
    : mode === "account"
      ? "此操作不可撤销。\n\n系统将删除本地所有数据、您自己 GitHub 仓库中的所有账本数据和 GitHub 上的个人设置\n\n（注意：您无法删除别人创建并共享给您的仓库数据。）"
      : "此操作不可撤销。\n\n系统将删除本地账本数据和您自己 GitHub 仓库中的所有账本数据。您的个人设置不会被删除。";

  showPopupWindow({
    title: currentLang === "en" ? "Confirm Deletion" : "确认删除",
    message,
    buttons: [
      {
        text: currentLang === "en" ? "Cancel" : "取消",
        primary: true,
        onClick: () => { }
      },
      {
        text: currentLang === "en" ? "Delete" : "删除",
        onClick: async () => {
          await set("pendingDelete", mode);
          const redirectUrl = `${window.location.origin}/?deleteMode=1`;
          if (token) {
            window.location.href = `/api/auth/login?redirect=${encodeURIComponent(redirectUrl)}`;
          } else {
            window.location.href = redirectUrl;
          }
        }
      }
    ],
    onOutsideClick: (overlay) => { overlay.remove(); } // simply remove overlay
  });
}
window.deleteAccount = deleteAccount;

async function performAccountDeletion(mode) {
  const ownedRepos = selectedRepos.ledgerRepos.filter(
    r => r.ownerId === window.currentUserId
  );

  // Only ask repo selection when deleting DATA, not account
  if (mode === "data") {
    if (ownedRepos.length > 1) {
      // Show multi-select popup and STOP execution here
      return showRepoMultiSelectPopup(ownedRepos, mode);
    }

    // If only one repo, auto-select it
    if (ownedRepos.length === 1) {
      await set("reposToDelete", [ownedRepos[0].id]);
    }
  }

  // If deleting ENTIRE ACCOUNT → delete ALL repos user owns
  if (mode === "account") {
    const allOwnedRepoIds = ownedRepos.map(r => r.id);
    await set("reposToDelete", allOwnedRepoIds);
  }

  showStatusMessage(
    currentLang === "en"
      ? "Deleting your data…"
      : "正在删除您的数据…",
    "info",
    4000 // ms
  );

  if (token) {
    // 1. Delete GitHub repos owned by this user
    await deleteLedgerFilesInRepo(mode, token);
  }

  // 2. Delete local data
  await deleteLocalData(mode);

  const successMessage =
    mode === "account"
      ? currentLang === "en"
        ? "Your account and all associated data have been deleted"
        : "您的账户和所有相关数据已删除"
      : currentLang === "en"
        ? "Your ledger data has been deleted"
        : "您的账本数据已删除";

  showStatusMessage(successMessage, "success", 4000);

  if (mode === "account") {
    await deleteLocalJsonData("github_token.json");
    await deleteLocalJsonData("selectedRepos.json");
  }
  window.location.href = "/";
}

async function deleteLocalData(mode) { // This function will not delete github_token and selectedRepos
  // 1. Read values to keep
  const token = await loadLocalJsonData("github_token.json", null);
  const repos = await loadLocalJsonData("selectedRepos.json", null);
  const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
  const reposToDelete = await get("reposToDelete") || [];

  // 2. Clear all localStorage and file system
  localStorage.clear();
  const root = await navigator.storage.getDirectory();
  for await (const name of root.keys()) {
    await root.removeEntry(name, { recursive: true });
  }

  // 3. Restore the values you want to keep
  if (token) await saveLocalJsonData("github_token.json", token);

  if (repos) {
    // Remove deleted repos from ledgerRepos
    const updatedLedgerRepos = repos.ledgerRepos.filter(
      r => !reposToDelete.includes(r.id)
    );

    // Update activeLedgerRepo if it was deleted
    let updatedActive = repos.activeLedgerRepo;
    if (updatedActive && reposToDelete.includes(updatedActive.id)) {
      updatedActive = updatedLedgerRepos.length > 0 ? updatedLedgerRepos[0] : null;
    }

    // Update personalSettingsRepo if needed (rare but possible)
    let updatedPersonalSettingsRepo = repos.personalSettingsRepo;
    if (updatedPersonalSettingsRepo && reposToDelete.includes(updatedPersonalSettingsRepo.id)) {
      updatedPersonalSettingsRepo = null;
    }

    // Save updated repos structure
    await saveLocalJsonData("selectedRepos.json", {
      ledgerRepos: updatedLedgerRepos,
      activeLedgerRepo: updatedActive,
      personalSettingsRepo: updatedPersonalSettingsRepo
    });
  }

  if (mode === "data") {
    if (personalSettings) await saveLocalJsonData("ledger-personal-settings.json", personalSettings);
  }

  // ⭐ If deleting entire account → also delete homeImages folder
  if (mode === "account") {
    try {
      await root.removeEntry("homeImages", { recursive: true });
    } catch (err) {
      // folder may not exist — safe to ignore
    }
  }

  // 4. Delete IndexedDB (idb-keyval)
  if (window.indexedDB) {
    await new Promise(resolve => {
      const req = indexedDB.deleteDatabase("keyval-store");
      req.onerror = () => resolve();
      req.onsuccess = () => resolve();
      req.onblocked = () => resolve();
    });
  }
}

function showRepoMultiSelectPopup(repos, mode) {
  const html = repos
    .map(
      r => `
        <label style="display:flex;align-items:center;gap:8px;margin:6px 0;">
          <input type="checkbox" value="${r.id}" />
          <span>${r.name}</span>
        </label>
      `
    )
    .join("");

  showPopupWindow({
    title: currentLang === "en" ? "Select Repositories" : "选择仓库",
    message:
      (currentLang === "en"
        ? "Select the repositories you want to delete data from:"
        : "请选择要删除数据的仓库：") +
      "<br><br>" +
      html,
    buttons: [
      {
        text: currentLang === "en" ? "Cancel" : "取消",
        primary: true,
        onClick: () => { }
      },
      {
        text: currentLang === "en" ? "Continue" : "继续",
        onClick: async () => {
          const checkboxes = document.querySelectorAll(
            ".popup-window input[type=checkbox]"
          );
          const selected = [...checkboxes]
            .filter(cb => cb.checked)
            .map(cb => Number(cb.value));

          if (selected.length === 0) {
            showStatusMessage(
              currentLang === "en"
                ? "Please select at least one repository"
                : "请至少选择一个仓库",
              "error",
              3000
            );
            return;
          }

          await set("reposToDelete", selected);

          // Continue deletion after selection
          performAccountDeletion(mode);
        }
      }
    ],
    onOutsideClick: (overlay) => { overlay.remove(); } // simply remove overlay
  });
}

async function deleteLedgerFilesInRepo(mode, token) {
  // Load selected repos (array of repo IDs)
  const reposToDelete = await get("reposToDelete") || [];

  for (const repo of selectedRepos.ledgerRepos) {
    // Skip repos not selected
    if (!reposToDelete.includes(repo.id)) continue;

    console.log("Cleaning ledger files in repo:", repo.name);

    async function deleteFolder(folder) {
      const list = await githubListDirectory(repo.name, folder, token);

      if (!Array.isArray(list)) {
        console.log(`Folder ${folder} does not exist in ${repo.name}`);
        return;
      }

      for (const file of list) {
        if (file.type === "file") {
          console.log("Deleting:", file.path);
          await githubDeleteFile(repo.name, file.path, file.sha, token);
        }
      }
    }

    await deleteFolder("entries");
    await deleteFolder("changelog");
    await githubDeleteIfExists(repo.name, "ledger-settings.json", token);
  }

  // ⭐ Only full account deletion wipes ledger-personal-settings.json
  if (mode === "account") {
    await githubUploadFile(
      selectedRepos.personalSettingsRepo.name,
      "ledger-personal-settings.json",
      { deleted: true, deletedAtTimestamp: Date.now() },
      token
    );
  }

  // ⭐ Clean up selection after use
  await del("reposToDelete");
}

async function githubListDirectory(repoName, path, token) {
  const res = await fetch(`https://api.github.com/repos/${repoName}/contents/${path}`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  if (res.status === 404) return []; // directory doesn't exist
  if (!res.ok) throw new Error(`GitHub directory read failed (${res.status}): ${repoName}/${path}`);
  return await res.json();
}

async function githubDeleteIfExists(repoName, path, token) {
  const res = await fetch(`https://api.github.com/repos/${repoName}/contents/${path}`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  if (res.status === 404) return;
  if (!res.ok) throw new Error(`GitHub read before deletion failed (${res.status}): ${repoName}/${path}`);

  const file = await res.json();
  await githubDeleteFile(repoName, path, file.sha, token);
}

async function githubDeleteFile(repoName, path, sha, token) {
  const res = await fetch(`https://api.github.com/repos/${repoName}/contents/${path}`, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      message: `Delete ${path}`,
      sha
    })
  });
  if (!res.ok) throw new Error(`GitHub deletion failed (${res.status}): ${repoName}/${path}`);
}

async function fetchUserRepos(token) {
  const res = await fetch("https://api.github.com/user/repos?per_page=100", {
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!res.ok) return [];
  return await res.json();
}

function showPopupWindow({ title, message, buttons = [], onOutsideClick }) {
  // Overlay
  const overlay = document.createElement("div");
  overlay.classList.add("glass-popup-overlay");

  // Close when clicking outside the popup
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) {
      onOutsideClick(overlay);
    }
  });

  // Popup window
  const popup = document.createElement("div");
  popup.classList.add("glass-popup-window");

  const titleEl = document.createElement("h3");
  titleEl.textContent = title;

  const msgEl = document.createElement("p");
  msgEl.innerHTML = message;

  const btnRow = document.createElement("div");
  btnRow.classList.add("glass-popup-buttons");

  // Dynamically create buttons
  buttons.forEach(btn => {
    const b = document.createElement("button");
    b.textContent = btn.text;
    b.classList.add("glass-popup-btn");

    if (btn.primary) b.classList.add("primary");

    b.addEventListener("click", () => {
      overlay.remove();
      popup.classList.remove("show");
      btn.onClick && btn.onClick();
    });

    btnRow.appendChild(b);
  });

  popup.appendChild(titleEl);
  popup.appendChild(msgEl);
  popup.appendChild(btnRow);

  overlay.appendChild(popup);
  document.body.appendChild(overlay);

  requestAnimationFrame(() => {
    popup.classList.add("show");
  });
  return overlay;
}

function showStatusMessage(message, type = 'info', duration = 2000) {

  const status = document.getElementById('statusMessage');
  const bottomNav = document.querySelector('.bottom-nav');

  const navHeight = bottomNav.offsetHeight; // px value 
  const navStyles = getComputedStyle(bottomNav);
  const navBottom = navStyles.bottom;
  const offset = `calc(${navHeight}px + ${navBottom} + 0.2rem)`;
  status.style.bottom = offset;

  status.textContent = message;
  status.style.display = 'inline-block';

  // Reset styles
  status.style.background = '';
  status.style.color = '';

  // Apply color based on type
  switch (type) {
    case 'success':
      status.style.color = 'green';
      break;
    case 'error':
      status.style.color = '#B22222';
      break;
    default: // 'info'
      status.style.color = '';
      break;
  }

  setTimeout(() => {
    status.style.display = 'none';
  }, duration);

}

function getDatePrefix(targetDate) {
  const t = translations[currentLang];

  const today = new Date();

  // Normalize both dates to midnight
  today.setHours(0, 0, 0, 0);
  const time = new Date(targetDate);
  time.setHours(0, 0, 0, 0);

  // Difference in days
  const diffDays = Math.round((time - today) / (1000 * 60 * 60 * 24));

  let prefix = "";
  switch (diffDays) {
    case -2: prefix = t.datePrefixes[0]; break;
    case -1: prefix = t.datePrefixes[1]; break;
    case 0: prefix = t.datePrefixes[2]; break;
    case 1: prefix = t.datePrefixes[3]; break;
    case 2: prefix = t.datePrefixes[4]; break;
    default: prefix = ""; break;
  }

  return prefix;
}

const amountSelector = document.getElementById("amount-selector");
const datetimeSelector = document.getElementById("datetime-selector");
const householdSelector = document.getElementById("household-selector");
const categorySelector = document.getElementById("category-selector");
const accountSelector = document.getElementById("account-selector");
const subjectSelector = document.getElementById("subject-selector");
const collectionSelector = document.getElementById("collection-selector");

const selectorList = [
  amountSelector,
  datetimeSelector,
  householdSelector,
  categorySelector,
  accountSelector,
  subjectSelector,
  collectionSelector
];

let lastButton = null;
let prevLastButton = null;

function isUrl(string) {
  if (!string) return false;

  return (
    string.startsWith("http://") ||
    string.startsWith("https://") ||
    string.startsWith("//") ||
    /\.(png|jpg|jpeg|gif|svg|webp)$/i.test(string)
  );
}

function createList(col, values) {
  clearTimeout(col._settleTimer);
  col.innerHTML = ""; // clear existing items
  const cyclic = col.matches("#datetime-selector .month-col, #datetime-selector .day-col, #datetime-selector .hour-col, #datetime-selector .minute-col");
  col._cycleLength = cyclic ? values.length : 0;

  values.forEach(v => {
    const div = document.createElement("div");
    div.className = "dt-item";

    // -----------------------------
    // CASE 1: Primitive value
    // -----------------------------
    if (typeof v === "string" || typeof v === "number") {
      div.textContent = v;
      col.appendChild(div);
      return;
    }

    // -----------------------------
    // CASE 2: Object (icon + name/value + optional note)
    // -----------------------------
    if (v && typeof v === "object") {
      const hasNote = "note" in v;
      if (v.id != null) div.dataset.id = v.id;

      const valueDiv = document.createElement("div");
      valueDiv.className = "selector-item";

      if ("icon" in v) {
        const iconSpan = document.createElement("span");
        iconSpan.className = "selector-item-icon";
        iconSpan.innerHTML = v.icon;
        valueDiv.appendChild(iconSpan);
      }

      const textBlock = document.createElement("div");
      textBlock.className = "text-block";

      const labelSpan = document.createElement("span");
      labelSpan.className = "selector-item-label";
      labelSpan.textContent = v.name || v.value || "";
      textBlock.appendChild(labelSpan);

      if (hasNote) {
        const notesSpan = document.createElement("span");
        notesSpan.className = "selector-item-notes";
        notesSpan.textContent = v.note;
        textBlock.appendChild(notesSpan);
      }

      valueDiv.appendChild(textBlock);
      div.appendChild(valueDiv);

      col.appendChild(div);
    }
  });

  if (col._cycleLength) {
    // Three identical runs allow a seamless wrap before recentering on the middle run.
    const items = [...col.children];
    for (let copy = 0; copy < 2; copy++) {
      items.forEach(item => col.appendChild(item.cloneNode(true)));
    }
  }
}

function centerSelectorItem(col, item, behavior = "instant") {
  if (!item || !col.clientHeight) return;
  col.parentElement.style.setProperty("--selector-highlight-height", `${item.offsetHeight}px`);
  const top = col.scrollTop + item.getBoundingClientRect().top - col.getBoundingClientRect().top
    - (col.clientHeight - item.offsetHeight) / 2;
  col.scrollTo({ top, behavior });
}

function runWhenSelectorSettles(col, callback) {
  let previousScrollTop = col.scrollTop;
  const check = () => {
    if (Math.abs(col.scrollTop - previousScrollTop) > 0.5) {
      previousScrollTop = col.scrollTop;
      col._settleTimer = setTimeout(check, 100);
    } else {
      callback();
    }
  };
  col._settleTimer = setTimeout(check, 350);
}

function trimYearRange(col) {
  const selected = col.querySelector(".dt-item.selected");
  if (!selected) return;
  const year = Number(selected.textContent);
  const previousTop = selected.getBoundingClientRect().top;
  [...col.children].forEach(item => {
    if (Math.abs(Number(item.textContent) - year) > 50) item.remove();
  });
  col.scrollTo({ top: col.scrollTop + selected.getBoundingClientRect().top - previousTop, behavior: "instant" });
}

function ensureYearRange(col, year, replace = false) {
  const minYear = 1;
  const maxYear = 9999;
  const target = Math.max(minYear, Math.min(maxYear, year));
  let first = col.firstElementChild;
  let last = col.lastElementChild;
  if (!first || (replace && (target < Number(first.textContent) || target > Number(last.textContent)))) {
    createList(col, []);
    first = last = null;
  }

  const selected = col.querySelector(".dt-item.selected");
  const previousTop = selected?.getBoundingClientRect().top;
  let start = first ? Number(first.textContent) : target;
  let end = last ? Number(last.textContent) : target - 1;
  const desiredStart = Math.max(minYear, target - 50);
  const desiredEnd = Math.min(maxYear, target + 50);
  if ((desiredStart < start && target - start < 10) || !first) {
    for (let yearValue = start - 1; yearValue >= desiredStart; yearValue--) {
      const item = document.createElement("div");
      item.className = "dt-item";
      item.textContent = yearValue;
      col.prepend(item);
    }
    start = desiredStart;
  }
  if ((desiredEnd > end && end - target < 10) || !last) {
    for (let yearValue = end + 1; yearValue <= desiredEnd; yearValue++) {
      const item = document.createElement("div");
      item.className = "dt-item";
      item.textContent = yearValue;
      col.appendChild(item);
    }
  }
  if (selected && previousTop !== undefined) {
    col.scrollTo({ top: col.scrollTop + selected.getBoundingClientRect().top - previousTop, behavior: "instant" });
  }
}

function ScrollToSelectItem(col, value = null, id = null, behavior = "instant") {
  function normalizeCycle() {
    const count = col._cycleLength;
    const items = [...col.querySelectorAll(".dt-item")];
    const selected = col.querySelector(".dt-item.selected");
    const index = items.indexOf(selected);
    if (!count || index < 0 || (index >= count && index < count * 2)) return;
    selected.classList.remove("selected");
    const target = items[count + index % count];
    target.classList.add("selected");
    centerSelectorItem(col, target);
  }

  function selectItem(item, behavior = "smooth") {
    if (!item) return;
    if (col.classList.contains("year-col")) ensureYearRange(col, Number(item.textContent));
    col.querySelector(".dt-item.selected")?.classList.remove("selected");
    item.classList.add("selected");
    centerSelectorItem(col, item, behavior);
    clearTimeout(col._settleTimer);
    if (col._cycleLength) {
      runWhenSelectorSettles(col, normalizeCycle);
    } else if (col.classList.contains("year-col") && col.children.length > 201) {
      runWhenSelectorSettles(col, () => trimYearRange(col));
    }
  }

  function moveSelection(steps) {
    if (!steps) return;
    let items = [...col.querySelectorAll(".dt-item")];
    let index = items.indexOf(col.querySelector(".dt-item.selected"));
    if (index < 0) return;
    if (col.classList.contains("year-col")) {
      const year = Math.max(1, Math.min(9999, Number(items[index].textContent) + steps));
      ensureYearRange(col, year);
      items = [...col.querySelectorAll(".dt-item")];
      index = items.indexOf(col.querySelector(".dt-item.selected"));
      steps = year - Number(items[index].textContent);
    }
    const count = col._cycleLength;
    if (count) {
      steps %= count;
      if (index + steps < 0 || index + steps >= items.length) {
        normalizeCycle();
        items = [...col.querySelectorAll(".dt-item")];
        index = items.indexOf(col.querySelector(".dt-item.selected"));
      }
    }
    const targetIndex = Math.max(0, Math.min(items.length - 1, index + steps));
    if (targetIndex !== index) {
      selectItem(items[targetIndex]);
      updateSelectorPreview(col);
    }
  }

  if (col.classList.contains("year-col") && typeof value === "number") {
    ensureYearRange(col, value, behavior !== "smooth");
  }
  const allItems = [...col.querySelectorAll(".dt-item")];
  const items = col._cycleLength
    ? allItems.slice(col._cycleLength, col._cycleLength * 2)
    : allItems;

  let target;

  if (id != null && items.some(item => item.dataset.id === String(id))) {
    target = items.find(item => item.dataset.id === String(id));
  } else if (typeof value === "number") {
    target = items.find(i => {

      const labelEl = i.querySelector(".selector-item-label"); // look for this class

      const text = labelEl ? labelEl.textContent.trim() : i.textContent.trim(); // if not found, take i.textContent
      return parseInt(text, 10) === value; // compare it to the target value
    });
    if (!target) target = items[items.length - 1];

  } else {
    target = items.find(i => {

      const labelEl = i.querySelector(".selector-item-label"); // look for this class

      const text = labelEl ? labelEl.textContent.trim() : i.textContent.trim(); // if not found, take i.textContent

      return text === String(value).trim(); // compare it to the target value
    });
    if (!target) target = items[0];
  }

  if (target && col._cycleLength && behavior === "smooth") {
    const selectedIndex = allItems.indexOf(col.querySelector(".dt-item.selected"));
    if (selectedIndex >= 0) {
      const matches = allItems.filter(item => item.textContent === target.textContent);
      target = matches.reduce((closest, item) =>
        Math.abs(allItems.indexOf(item) - selectedIndex) < Math.abs(allItems.indexOf(closest) - selectedIndex)
          ? item : closest);
    }
  }
  if (target) selectItem(target, behavior);

  // Initialize state on the element
  col._touchMoved = false;
  col._wheelDelta = 0;
  col._touchStartY = 0;
  col._lastStep = 0;

  // Remove old listeners if they exist
  if (col._handlers) {
    col.removeEventListener("click", col._handlers.click);
    col.removeEventListener("wheel", col._handlers.wheel);
    col.removeEventListener("touchstart", col._handlers.touchstart);
    col.removeEventListener("touchmove", col._handlers.touchmove);
    col.removeEventListener("touchend", col._handlers.touchend);
  }

  col._handlers = {
    click: (e) => {
      if (!col._touchMoved) {
        const item = e.target.closest(".dt-item");
        if (item && col.contains(item)) {
          selectItem(item);
          updateSelectorPreview(col);
        }
      }
    },

    wheel: (e) => {
      e.preventDefault();
      if (!e.deltaY) return;
      if (e.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) {
        col._wheelDelta = 0;
        moveSelection(Math.sign(e.deltaY));
        return;
      }
      if (Math.sign(col._wheelDelta) !== Math.sign(e.deltaY)) col._wheelDelta = 0;
      col._wheelDelta += e.deltaY;
      const itemHeight = col.querySelector(".dt-item")?.offsetHeight || 40;
      if (Math.abs(col._wheelDelta) < itemHeight) return;
      const step = Math.sign(col._wheelDelta);
      col._wheelDelta = 0;
      moveSelection(step);
    },

    touchstart: (e) => {
      col._touchMoved = false;
      col._touchStartY = e.touches[0].clientY;
      col._lastStep = 0;
    },

    touchmove: (e) => {
      e.preventDefault();
      col._touchMoved = true;

      const currentY = e.touches[0].clientY;
      const dy = currentY - col._touchStartY;
      const itemHeight = col.querySelector(".dt-item")?.offsetHeight || 40;
      const steps = Math.round(dy / itemHeight);

      if (steps !== col._lastStep) {
        moveSelection(col._lastStep - steps);
        col._lastStep = steps;
      }
    },

    touchend: () => {
      col._touchStartY = 0;
      col._lastStep = 0;
    }
  };

  col.addEventListener("click", col._handlers.click);
  col.addEventListener("wheel", col._handlers.wheel, { passive: false });
  col.addEventListener("touchstart", col._handlers.touchstart, { passive: false });
  col.addEventListener("touchmove", col._handlers.touchmove, { passive: false });
  col.addEventListener("touchend", col._handlers.touchend, { passive: false });
}

const selectorResizeObserver = new ResizeObserver(entries => {
  entries.forEach(({ target }) => centerSelectorItem(target, target.querySelector(".dt-item.selected")));
});
document.querySelectorAll(".selector .dt-col").forEach(col => selectorResizeObserver.observe(col));

function updateSelectorPreview(updatedCol) {
  if (!lastButton) return;

  const subWorkspace = getRenderedTransactionWorkspace();

  const inputType = subWorkspace.inputType;

  const activeForm = inputType + "-form";

  if (lastButton.dataset.type === "datetime") {

    // update day column when year and month are changed
    if (
      updatedCol.classList.contains("year-col") ||
      updatedCol.classList.contains("month-col")
    ) {
      subWorkspace.inputTransactionTimeRaw.dd = getSelectedValue(datetimeSelector, ".day-col");
      updateDayColumn();
      ScrollToSelectItem(datetimeSelector.querySelector(".day-col"), subWorkspace.inputTransactionTimeRaw.dd);
    }

    const yEl = datetimeSelector.querySelector(".year-col .selected");
    const mEl = datetimeSelector.querySelector(".month-col .selected");
    const dEl = datetimeSelector.querySelector(".day-col .selected");
    const hEl = datetimeSelector.querySelector(".hour-col .selected");
    const minEl = datetimeSelector.querySelector(".minute-col .selected");

    if (!yEl || !mEl || !dEl || !hEl || !minEl) return;

    let yyyy = Number(yEl.textContent);
    let mm = Number(mEl.textContent);
    let dd = Number(dEl.textContent);
    let hh = Number(hEl.textContent);
    let min = Number(minEl.textContent);

    const dateObj = makeLocalDate(yyyy, mm, dd, hh, min, subWorkspace.inputTransactionTimeRaw.ss);
    const prefix = getDatePrefix(dateObj);

    subWorkspace.inputTransactionTimeRaw.yyyy = yyyy;
    subWorkspace.inputTransactionTimeRaw.mm = mm;
    subWorkspace.inputTransactionTimeRaw.dd = dd;
    subWorkspace.inputTransactionTimeRaw.hh = hh;
    subWorkspace.inputTransactionTimeRaw.min = min;

    yyyy = String(yyyy).padStart(4, "0");
    mm = String(mm).padStart(2, "0");
    dd = String(dd).padStart(2, "0");
    hh = String(hh).padStart(2, "0");
    min = String(min).padStart(2, "0");

    subWorkspace.inputTransactionTime = `${yyyy}-${mm}-${dd} ${hh}:${min}:${String(subWorkspace.inputTransactionTimeRaw.ss).padStart(2, "0")}`;

    lastButton.textContent = `${prefix}${yyyy}-${mm}-${dd} ${hh}:${min}`;
    lastButton.dataset.value = dateObj.toISOString();

  } else if (lastButton.dataset.type === "household") {
    const hhEl = householdSelector.querySelector(".household-col .selected");

    if (!hhEl) return;

    const [inputRepoId, household] = Object.entries(householdDocs).find(
      ([id, h]) => h.name.toLowerCase() === hhEl.textContent.toLowerCase()
    ) || [];

    subWorkspace[subWorkspace.inputType].repoId = inputRepoId;

    lastButton.textContent = household.name;
    lastButton.dataset.value = inputRepoId;

    // update other buttons when household change
    let categoryBtn = document.querySelector(`#${activeForm} .selector-button[data-type='category']`);
    if (categoryBtn) { setDefaultCategory(categoryBtn, subWorkspace) };

  } else if (lastButton.dataset.type === "category") {
    const primaryCol = categorySelector.querySelector(".primary-col");
    const secondaryCol = categorySelector.querySelector(".secondary-col");

    // update secondary column if primary is changed
    if (updatedCol.classList.contains("primary-col")) {
      updateSecondaryColumn(lastButton, subWorkspace, secondaryCol);
      ScrollToSelectItem(secondaryCol);
    }

    const { icon: sIcon, name: sName } =
      getSelectedValue(categorySelector, ".secondary-col", true);

    subWorkspace[inputType].secondaryCategory = sName;
    subWorkspace[inputType].secondaryCategoryIcon = sIcon;

    subWorkspace[inputType].catInnerHTML = `${subWorkspace[inputType].primaryCategory} &gt; ${subWorkspace[inputType].secondaryCategory}`;

    lastButton.innerHTML = subWorkspace[inputType].catInnerHTML;
  } else if (['account', 'fromAccount', 'toAccount'].includes(lastButton.dataset.type)) {
    const inputRepoId = subWorkspace[subWorkspace.inputType].repoId;

    const accountTypeCol = accountSelector.querySelector(".primary-col");
    const accountCol = accountSelector.querySelector(".secondary-col");

    if (["expense", "income", "balance"].includes(inputType)) {
      // update secondary column if primary is changed
      if (updatedCol.classList.contains("primary-col")) {
        updateSecondaryColumn(lastButton, subWorkspace, accountCol);
        ScrollToSelectItem(accountCol);
      }

      const { icon: sIcon, name: sName } =
        getSelectedValue(accountSelector, ".secondary-col", true);

      const accountName = sName.replace(/\s*\([^)]*\)$/, "");

      const selectedId = accountCol.querySelector(".dt-item.selected")?.dataset.id;
      subWorkspace[inputType].accountInfo = findAccountById(inputRepoId, selectedId);
      if (!subWorkspace[inputType].accountInfo) {
        console.error("Selected account could not be identified", selectedId);
        showStatusMessage(currentLang === "zh" ? "无法识别所选账户。" : "Could not identify the selected account.", "error");
        return;
      }

      // Extract account info
      const info = subWorkspace[inputType].accountInfo;
      const accountObj = info.account;
      const accountIcon = accountObj.icon || "";
      const accountCurrency = accountObj.currency;

      subWorkspace[inputType].accountInnerHTML = `${accountName} (${accountCurrency})`;

      lastButton.innerHTML = subWorkspace[inputType].accountInnerHTML;
    } else { // for transfer
      const { icon: pIcon, name: pName } =
        getSelectedValue(accountSelector, ".primary-col", true);
      const { icon: sIcon, name: sName } =
        getSelectedValue(accountSelector, ".secondary-col", true);

      const fromAccountName = pName.replace(/\s*\([^)]*\)$/, "");
      const toAccountName = sName.replace(/\s*\([^)]*\)$/, "");

      subWorkspace.transfer.fromAccountInfo = findAccountById(inputRepoId, accountTypeCol.querySelector(".dt-item.selected")?.dataset.id);
      subWorkspace.transfer.toAccountInfo = findAccountById(inputRepoId, accountCol.querySelector(".dt-item.selected")?.dataset.id);
      if (!subWorkspace.transfer.fromAccountInfo || !subWorkspace.transfer.toAccountInfo) {
        console.error("Selected transfer accounts could not be identified");
        showStatusMessage(currentLang === "zh" ? "无法识别所选账户。" : "Could not identify the selected account.", "error");
        return;
      }

      const from = subWorkspace.transfer.fromAccountInfo.account;
      const fromIcon = from.icon || "";
      const fromName = from.name;
      const fromCurrency = from.currency;

      subWorkspace.transfer.fromAccountInnerHTML = `${fromName} (${fromCurrency})`;

      const to = subWorkspace.transfer.toAccountInfo.account;
      const toIcon = to.icon || "";
      const toName = to.name;
      const toCurrency = to.currency;

      subWorkspace.transfer.toAccountInnerHTML = `${toName} (${toCurrency})`;

      let fromAccountBtn = document.querySelector(`#${activeForm} .selector-button[data-type='fromAccount']`);
      let toAccountBtn = document.querySelector(`#${activeForm} .selector-button[data-type='toAccount']`);

      fromAccountBtn.innerHTML = subWorkspace.transfer.fromAccountInnerHTML;
      toAccountBtn.innerHTML = subWorkspace.transfer.toAccountInnerHTML;

      if (fromCurrency === toCurrency) {
        subWorkspace.transfer.sameCurrency = true;

        document.getElementById("simple-transfer-amount-row").style.display = "block";
        document.getElementById("exchange-transfer-amount-row").style.display = "none";

        // make sure simple amount is updated
        let amountBtn = document.querySelector(`#${activeForm} .amount-button`);
        let calculationBtn = document.querySelector(`#${activeForm} .calculation`);

        if (subWorkspace.amount == null) {
          subWorkspace.amount = 0;
          subWorkspace.calculation = "";
        }
        amountBtn.textContent = subWorkspace.amount.toFixed(2);
        calculationBtn.textContent = subWorkspace.calculation;

      } else {
        subWorkspace.transfer.sameCurrency = false;

        document.getElementById("transfer-from-currency").textContent = fromCurrency;
        document.getElementById("transfer-to-currency").textContent = toCurrency;

        document.getElementById("simple-transfer-amount-row").style.display = "none";
        document.getElementById("exchange-transfer-amount-row").style.display = "grid";

        // make sure exchange amount is updated
        let fromAmountBtn = document.getElementById('transfer-from-amount');
        let fromCalculationBtn = document.getElementById('transfer-from-calculation');
        if (subWorkspace.amount == null) {
          subWorkspace.amount = 0;
          subWorkspace.calculation = "";
        }
        fromAmountBtn.textContent = subWorkspace.amount.toFixed(2);
        fromCalculationBtn.textContent = subWorkspace.calculation;
      }
    }
  } else if (lastButton.dataset.type === "subject") {
    const { icon: icon, name: name } =
      getSelectedValue(subjectSelector, ".subject-col", true);

    subWorkspace[inputType].subject = name;
    subWorkspace[inputType].subjectIcon = icon;

    lastButton.innerHTML = `${name}`;
  } else if (lastButton.dataset.type === "collection") {
    const { icon: icon, name: name } =
      getSelectedValue(collectionSelector, ".collection-col", true);

    subWorkspace[inputType].collection = name;
    subWorkspace[inputType].collectionIcon = icon;

    lastButton.innerHTML = `${name}`;
  }
}

// Remove known prefixes
function removeDatePrefix(text) {
  const t = translations[currentLang];

  const prefixes = t.datePrefixes || [];

  if (prefixes.length === 0) return text;

  // Escape special regex characters in prefixes
  const escaped = prefixes.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

  const regex = new RegExp(`^(${escaped.join("|")})\\s*`, "i");

  return text.replace(regex, "");
}

/* Initialize selector */
(function initDatetimeSelector() {
  const yearCol = datetimeSelector.querySelector(".year-col");
  const monthCol = datetimeSelector.querySelector(".month-col");
  const hourCol = datetimeSelector.querySelector(".hour-col");
  const minuteCol = datetimeSelector.querySelector(".minute-col");

  ensureYearRange(yearCol, new Date().getFullYear());
  createList(monthCol, Array.from({ length: 12 }, (_, i) => i + 1));
  createList(hourCol, Array.from({ length: 24 }, (_, i) => i));
  createList(minuteCol, Array.from({ length: 60 }, (_, i) => i));
})();

function initLedgerSelector() {
  const col = document.querySelector("#household-selector .household-col");

  // Get names for display
  const repoNames = selectedRepos.ledgerRepos
    .map(r => r.full_name)   // "user/repo"
    .filter(Boolean);

  createList(col, repoNames);
}

function updateDayColumn() {
  const subWorkspace = getRenderedTransactionWorkspace();

  subWorkspace.inputTransactionTimeRaw.yyyy = getSelectedValue(datetimeSelector, ".year-col");
  subWorkspace.inputTransactionTimeRaw.mm = getSelectedValue(datetimeSelector, ".month-col");

  const days = daysInMonth(subWorkspace.inputTransactionTimeRaw.yyyy, subWorkspace.inputTransactionTimeRaw.mm);
  const dayCol = datetimeSelector.querySelector(".day-col");
  if (dayCol._cycleLength !== days) {
    createList(dayCol, Array.from({ length: days }, (_, i) => i + 1));
  }
}

function updateSecondaryColumn(lastButton, subWorkspace, secondaryCol) {
  const t = translations[currentLang];

  const inputType = subWorkspace.inputType;
  const inputRepoId = subWorkspace[inputType].repoId;
  let cats = null;
  let primaryCat = null;
  let secondaries = null;
  let secondaryList = [];

  const settings = settingsMap[inputRepoId];   // ledger settings for this repo

  if (lastButton.dataset.type === "category") {
    cats = settings[inputType + '-categories'];

    const { icon: pIcon, name: pName } =
      getSelectedValue(categorySelector, ".primary-col", true);

    subWorkspace[inputType].primaryCategory = pName;
    subWorkspace[inputType].primaryCategoryIcon = pIcon;

    // Find the primary category object that matches the selected primary name
    primaryCat = cats.find(cat => cat.primary === subWorkspace[inputType].primaryCategory);

    // If found, use its secondaries; otherwise fallback to empty list
    secondaries = primaryCat ? primaryCat.secondaries : [];

    // Build the list of secondary items as objects
    secondaryList = secondaries.map(sec => ({
      icon: sec.icon || "",
      name: sec.name || ""
    }));

  } else if (lastButton.dataset.type === "account") {
    cats = settings.accounts;

    const inputAccountTypeString = getSelectedValue(accountSelector, ".primary-col", false);
    const reverseMap = Object.fromEntries(Object.entries(t).map(([key, value]) => [value, key]));
    const inputAccountType = reverseMap[inputAccountTypeString];

    subWorkspace[inputType].accountInfo.type = inputAccountType;

    const accountsByType = cats[inputAccountType];

    if (!accountsByType) return [];

    accountsByType.forEach(acc => {
      const subs = acc["sub-accounts"] || [];

      if (subs.length > 0) {
        // Use sub-accounts
        subs.forEach(sub => {
          secondaryList.push({
            id: sub.id,
            icon: sub.icon,
            name: `${sub.name} (${sub.currency})`
          });
        });
      } else {
        // Use the account itself
        secondaryList.push({
          id: acc.id,
          icon: acc.icon,
          name: `${acc.name} (${acc.currency})`
        });
      }
    });
  }

  // Populate the secondary column
  createList(secondaryCol, secondaryList);
}

function getSelectedValue(selector, colName, strip = false) {
  const col = selector.querySelector(colName);
  if (!col) return "";

  // Prefer a .selected item; fall back to the column root if needed
  const selectedItem = col.querySelector(".selected") || col;

  // If strip=true, return structured parts from separate elements
  if (strip) {
    let icon;

    const iconEl = selectedItem.querySelector(".selector-item-icon");
    if (iconEl) {
      icon = iconEl.innerHTML;
    }

    const labelEl = selectedItem.querySelector(".selector-item-label");
    const name = labelEl.textContent.trim();

    return { icon, name };
  }

  // Otherwise, return the full text (legacy behavior)
  const labelEl = selectedItem.querySelector(".label") || selectedItem;
  const text = labelEl.textContent.trim();

  // Return number if purely numeric, else string
  return (/^-?\d+(\.\d+)?$/.test(text)) ? Number(text) : text;
}

function makeLocalDate(year, month, day, hour = 0, minute = 0, second = 0) {
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(hour, minute, second, 0);
  return date;
}

function daysInMonth(year, month) {
  return makeLocalDate(year, month + 1, 0).getDate();
}

function selectWorkspaceDateTime(subWorkspace) {
  const dayCol = datetimeSelector.querySelector(".day-col");
  const previousDay = Number(dayCol.querySelector(".dt-item.selected")?.textContent);
  const previousDayCount = dayCol._cycleLength;
  ScrollToSelectItem(datetimeSelector.querySelector(".year-col"), subWorkspace.inputTransactionTimeRaw.yyyy, null, "smooth");
  ScrollToSelectItem(datetimeSelector.querySelector(".month-col"), subWorkspace.inputTransactionTimeRaw.mm, null, "smooth");
  updateDayColumn();
  if (previousDay && previousDayCount !== dayCol._cycleLength) {
    ScrollToSelectItem(dayCol, Math.min(previousDay, dayCol._cycleLength));
  }
  ScrollToSelectItem(dayCol, subWorkspace.inputTransactionTimeRaw.dd, null, "smooth");
  ScrollToSelectItem(datetimeSelector.querySelector(".hour-col"), subWorkspace.inputTransactionTimeRaw.hh, null, "smooth");
  ScrollToSelectItem(datetimeSelector.querySelector(".minute-col"), subWorkspace.inputTransactionTimeRaw.min, null, "smooth");
}

function clickToSetToday() {
  const subWorkspace = getRenderedTransactionWorkspace();
  const today = new Date();
  const raw = subWorkspace.inputTransactionTimeRaw;
  raw.yyyy = today.getFullYear();
  raw.mm = today.getMonth() + 1;
  raw.dd = today.getDate();
  selectWorkspaceDateTime(subWorkspace);
  updateSelectorPreview(datetimeSelector.querySelector(".day-col"));
}
window.clickToSetToday = clickToSetToday;

function clickToSetNow() {
  const subWorkspace = getRenderedTransactionWorkspace();

  const inputType = subWorkspace.inputType;

  const activeForm = inputType + "-form";

  let btn = document.querySelector(`#${activeForm} .selector-button[data-type='datetime']`);
  if (btn) setCurrentTime(btn, subWorkspace);

  selectWorkspaceDateTime(subWorkspace);
}
window.clickToSetNow = clickToSetNow;

function showSelector(selName) {
  if (prevLastButton !== lastButton) { // when switching to a different button
    if (openSelector === 'amount') { // if previously was an amount-selector
      prevLastButton?.classList.remove("amount-active");
    } else {
      document.querySelectorAll('.form-row.active')
        .forEach(row => row.classList.remove('active'));
    }
  }

  if (selName !== 'amount') { // if currently not an amount-selector
    if (lastButton) {
      lastButton.closest('.form-row')?.classList.add('active');
    }
  }

  // Case 1: same selector already open → do nothing
  if (openSelector === selName) {
    return document.getElementById(selName + '-selector');
  }

  // Case 2: another selector is open → close it
  if (openSelector) {
    const prevSel = document.getElementById(openSelector + '-selector');
    if (prevSel) {
      prevSel.style.transform = 'translateY(120%)';
    }
  }

  history.pushState({ selector: true, pageHistoryId: transactionRenderedHistoryId }, '', location.href);

  // Open the new selector in cases 2 and 3
  openSelector = selName;

  const sel = document.getElementById(selName + '-selector');
  if (sel) {
    sel.style.transform = 'translateY(0)';

    if (selName === 'amount') {
      // Auto height based on content
      sel.style.height = 'auto';
      sel.style.maxHeight = '80vh'; // optional safety cap

      keypadOpen = true;
    } else {
      // Fixed height for all other selectors
      sel.style.height = '30vh';
    }
  }

  return sel
}

function closeSelector() {
  if (!openSelector) return;

  keypadOpen = false; // keep it false regardless of what selector is open, in case of unexpected interception of keys

  if (openSelector === 'amount') {
    lastButton?.classList.remove("amount-active");
  } else {
    document.querySelectorAll('.form-row.active')
      .forEach(row => row.classList.remove('active'));
  }

  const sel = document.getElementById(openSelector + '-selector');
  if (sel) {
    sel.style.transform = 'translateY(120%)';
  }
  openSelector = null;

  stopBackspaceHold();

}
window.closeSelector = closeSelector;

let returnButtonPressed = false;

function onReturnButton() {
  returnButtonPressed = true;
  history.back();
}
window.onReturnButton = onReturnButton;

window.addEventListener('popstate', (e) => {
  if (removedPageHistoryIds.has(e.state?.pageHistoryId)) {
    history.back();
    return;
  }
  if (openSelector) {
    closeSelector();

    if (returnButtonPressed) {
      returnButtonPressed = false; // reset
      goBack(); // This logic is to handle goBack when selector is open. Only goBack when clicking on return button. At system back gesture, close selector only, do not goBack. A second gesture when selector is closed can goBack.  
    }

    return
  }

  if (historyStack.length > 1) {
    returnButtonPressed = false; // reset
    goBack();
  }
});

const allowedKeys = {
  "0": "0",
  "1": "1",
  "2": "2",
  "3": "3",
  "4": "4",
  "5": "5",
  "6": "6",
  "7": "7",
  "8": "8",
  "9": "9",
  ".": ".",
  "+": "+",
  "-": "-",
  "*": "×",   // map keyboard * to ×
  "/": "÷",   // map keyboard / to ÷
  "(": "(",
  ")": ")",
  "Backspace": "backspace",
  "Enter": "confirm"
};

let isHoldingBackspace = false;
let backspaceInterval = null;
let backspaceClearTimeout = null;

document.addEventListener("keydown", e => {
  if (!keypadOpen) return; // only respond when keypad is open

  if (!(e.key in allowedKeys)) return;

  e.preventDefault();

  const mapped = allowedKeys[e.key];

  // Handle keyboard backspace hold
  if (mapped === 'backspace') {
    if (!isHoldingBackspace) {
      startBackspaceHold();
    }
    return;
  }

  // Handle keyboard confirm
  if (mapped === 'confirm') {
    closeSelector();
    return;
  }

  handleAmountKey(mapped);
});

document.addEventListener("keyup", e => {
  if (!keypadOpen) return; // only respond when keypad is open

  if (allowedKeys[e.key] === "backspace") {
    stopBackspaceHold();
  }
});

function startBackspaceHold() {
  isHoldingBackspace = true;

  // 1. Delete once immediately
  handleAmountKey("backspace");

  // 2. After 300ms, start slow repeating
  backspaceInterval = setInterval(() => {
    handleAmountKey("backspace");
  }, 120); // slower, more natural

  // 3. After 800ms of holding → clear all
  backspaceClearTimeout = setTimeout(() => {
    clearAllAmount();
  }, 800);
}

function stopBackspaceHold() {
  isHoldingBackspace = false;

  if (backspaceInterval) {
    clearInterval(backspaceInterval);
    backspaceInterval = null;
  }

  if (backspaceClearTimeout) {
    clearTimeout(backspaceClearTimeout);
    backspaceClearTimeout = null;
  }
}

function clearAllAmount() {
  if (!lastButton) return;

  const calcLabel = lastButton.querySelector(".calculation");
  const amountButton = lastButton.querySelector(".amount-button");

  calcLabel.textContent = "";
  tryUpdateAmount("", amountButton);
}

function getAmountColor(amountButton) {
  const id = amountButton.id;

  if (id === 'expense-amount') return 'var(--expense-color)';
  if (id === 'income-amount') return 'var(--income-color)';

  return 'var(--text)';
}

function tryUpdateAmount(expr, amountButton) {
  const t = translations[currentLang];

  const calcLabel = amountButton.closest('.amount-row').querySelector('.calculation');

  const subWorkspace = getRenderedTransactionWorkspace();

  const inputType = subWorkspace.inputType;

  if (!expr) {
    amountButton.textContent = "0.00";
    if (inputType === 'transfer') {
      if (amountButton.id === 'transfer-to-amount') {
        subWorkspace.transfer.toAmount = 0;
        subWorkspace.transfer.toCalculation = "";
      } else {
        subWorkspace.amount = 0;
        subWorkspace.calculation = "";
      }

      if (['transfer-from-amount', 'transfer-to-amount'].includes(amountButton.id)) {
        // Update labels
        const fromLabel = document.getElementById("exchange-rate-from-label");
        const toLabel = document.getElementById("exchange-rate-to-label");

        fromLabel.textContent = ``;
        toLabel.textContent = ``;
        subWorkspace.transfer.fromExchangeRate = 0;
        subWorkspace.transfer.toExchangeRate = 0;
      }

    } else {
      subWorkspace.amount = 0;
      subWorkspace.calculation = "";
    }

    // Empty expression → reset colors
    calcLabel.style.color = 'grey';
    amountButton.style.color = getAmountColor(amountButton);
    return;

  } else {
    if (inputType === 'transfer') {
      if (amountButton.id === 'transfer-to-amount') {
        subWorkspace.transfer.toCalculation = expr; // raw expression
      } else {
        subWorkspace.calculation = expr; // raw expression
      }
    } else {
      subWorkspace.calculation = expr; // raw expression
    }
  }

  function parenBalance(expr) {
    let count = 0;
    for (const c of expr) {
      if (c === "(") count++;
      if (c === ")") count--;
    }
    return count; // positive = missing ')', negative = invalid
  }

  let safeExpr = expr.replace(/×/g, '*').replace(/÷/g, '/');
  let autoFixed = false;

  const balance = parenBalance(safeExpr);

  if (balance > 0) {
    // Missing closing parens → auto-fix
    safeExpr += ")".repeat(balance);
    autoFixed = true;
  }

  try {
    const result = Function(`"use strict"; return (${safeExpr})`)();

    if (typeof result === 'number' && isFinite(result)) {
      // VALID expression
      amountButton.textContent = result.toFixed(2);
      if (inputType === 'transfer') {
        if (amountButton.id === 'transfer-to-amount') {
          subWorkspace.transfer.toAmount = result;  // numeric
        } else {
          subWorkspace.amount = result;             // numeric
        }

        if (['transfer-from-amount', 'transfer-to-amount'].includes(amountButton.id)) {
          const fromBtn = document.getElementById("transfer-from-amount");
          const toBtn = document.getElementById("transfer-to-amount");

          const fromVal = parseFloat(fromBtn.textContent) || 0;
          const toVal = parseFloat(toBtn.textContent) || 0;

          // Avoid division by zero
          const ratio = fromVal > 0 ? (toVal / fromVal) : 0;
          const reverseRatio = toVal > 0 ? (fromVal / toVal) : 0;

          // Update labels
          const fromLabel = document.getElementById("exchange-rate-from-label");
          const toLabel = document.getElementById("exchange-rate-to-label");

          fromLabel.textContent = `⇂ ${t.exchangeRate}: ${ratio.toFixed(4)}`;
          toLabel.textContent = `↿ ${t.exchangeRate}: ${reverseRatio.toFixed(4)}`;

          subWorkspace.transfer.fromExchangeRate = ratio;
          subWorkspace.transfer.toExchangeRate = reverseRatio;
        }

      } else {
        subWorkspace.amount = result;             // numeric
      }

      if (balance > 0) { // parenthesis not balanced
        calcLabel.style.color = 'red';
      } else { // normal cases
        calcLabel.style.color = 'grey';
      }
      amountButton.style.color = getAmountColor(amountButton);
    } else {
      // Not a number → error
      calcLabel.style.color = 'red';
      amountButton.style.color = 'red';
    }

  } catch (e) {
    console.log(e)
    // INVALID expression → error
    calcLabel.style.color = 'red';
    amountButton.style.color = 'red';
  }
}

function handleAmountKey(key) {
  if (!lastButton) return;

  const calcLabel = lastButton.querySelector('.calculation');
  const amountButton = lastButton.querySelector('.amount-button');

  let expr = calcLabel.textContent.trim();

  // Handle backspace
  if (key === 'backspace') {
    if (expr.length === 0) {
      return; // nothing to delete
    }

    expr = expr.slice(0, -1);
    calcLabel.textContent = expr;
    tryUpdateAmount(expr, amountButton);
    return;
  }

  // Handle confirm
  if (key === 'confirm') {
    // You may want to close selector here
    closeSelector();
    return;
  }

  const isOp = c => "+-×÷".includes(c);
  const isParen = c => "()".includes(c);
  const last = expr.slice(-1);

  // Identify current number segment
  const lastNumber = expr.split(/[-+×÷]/).pop();

  // 1. Prevent two decimals in one number
  if (key === "." && lastNumber.includes(".")) {
    return;
  }

  if (last) {
    // 2. Prevent parentheses next to operators
    if (isParen(key) && isOp(last)) return;
    if (isOp(key) && isParen(last)) return;

    // 3. Replace operator if two typed consecutively
    if (isOp(key) && isOp(last)) {
      expr = expr.slice(0, -1) + key;
      calcLabel.textContent = expr;
      tryUpdateAmount(expr, amountButton);
      return;
    }
  }

  // Append normal key
  expr += key;
  calcLabel.textContent = expr;

  // Try evaluating
  tryUpdateAmount(expr, amountButton);
}

/* Open selector */
document.querySelectorAll(".amount-row").forEach(btn => {
  btn.onclick = e => {
    e.stopPropagation();
    prevLastButton = lastButton; // keep track of the previous button pressed
    lastButton = btn;

    // Show the desired selector
    showSelector('amount')

    lastButton.classList.add("amount-active");
  };
});

let touchActive = false;

// listener for amount-selector keys
document.querySelectorAll('#amount-selector .keys button').forEach(key => {

  // MOUSE (desktop)
  key.addEventListener('mousedown', e => {
    if (touchActive) return; // ignore synthetic mouse events
    e.preventDefault();
    key.classList.add('pressed');
    if (navigator.vibrate) navigator.vibrate(30);

    const k = key.dataset.key;

    if (k === 'backspace') {
      startBackspaceHold();
    } else {
      handleAmountKey(k);
    }
  });

  key.addEventListener('mouseup', () => {
    if (touchActive) return;
    key.classList.remove('pressed');
    stopBackspaceHold();
  });

  key.addEventListener('mouseleave', () => {
    if (touchActive) return;
    key.classList.remove('pressed');
    stopBackspaceHold();
  });

  // block right click
  key.addEventListener("contextmenu", e => e.preventDefault());

  // TOUCH
  key.addEventListener('touchstart', e => {
    touchActive = true; // mark that this interaction is touch 
    e.preventDefault();
    key.classList.add('pressed');
    if (navigator.vibrate) navigator.vibrate(30);

    const k = key.dataset.key;

    if (k === 'backspace') {
      startBackspaceHold();
    } else {
      handleAmountKey(k);
    }
  });

  key.addEventListener('touchend', () => {
    key.classList.remove('pressed');
    stopBackspaceHold();
    setTimeout(() => touchActive = false, 50); // allow next tap
  });

  key.addEventListener('touchcancel', () => {
    key.classList.remove('pressed');
    stopBackspaceHold();
    touchActive = false;
  });
});

document.querySelectorAll(".selector-button[data-type='datetime']").forEach(btn => {
  btn.onclick = e => {
    e.stopPropagation();
    prevLastButton = lastButton; // keep track of the previous button pressed
    lastButton = btn;

    // Show the desired selector
    showSelector('datetime')
  };
});

document.querySelectorAll(".selector-button[data-type='household']")
  .forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      prevLastButton = lastButton; // keep track of the previous button pressed
      lastButton = btn;

      showSelector('household')

      ScrollToSelectItem(householdSelector.querySelector(".household-col"), btn.textContent);
    };
  });

document.querySelectorAll(".selector-button[data-type='category']")
  .forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      prevLastButton = lastButton; // keep track of the previous button pressed
      lastButton = btn;

      const sel = showSelector('category')

      const subWorkspace = getRenderedTransactionWorkspace();

      const inputType = subWorkspace.inputType;

      const manageLabelsBtn = document.getElementById("selector-manage-category-btn");
      manageLabelsBtn.onclick = f => {
        f.stopPropagation();

        sel.style.transform = 'translateY(120%)';
        openSelector = null;
        if (inputType === "expense") { prepareRepoTabs('manage-labels', 'expense-categories', translations[currentLang].manageExpenseCategories) };
        if (inputType === "income") { prepareRepoTabs('manage-labels', 'income-categories', translations[currentLang].manageIncomeCategories) };
      };

      ScrollToSelectItem(categorySelector.querySelector(".primary-col"), subWorkspace[inputType].primaryCategory);
      ScrollToSelectItem(categorySelector.querySelector(".secondary-col"), subWorkspace[inputType].secondaryCategory);
    };
  });

document.querySelectorAll(".selector-button[data-type='account']").
  forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      prevLastButton = lastButton; // keep track of the previous button pressed
      lastButton = btn;

      const sel = showSelector('account');

      const manageLabelsBtn = document.getElementById("selector-manage-account-btn");
      manageLabelsBtn.onclick = f => {
        f.stopPropagation();

        sel.style.transform = 'translateY(120%)';
        openSelector = null;
        prepareRepoTabs('accounts', 'accounts', translations[currentLang].navAccounts);
      };

      const subWorkspace = getRenderedTransactionWorkspace();

      const inputType = subWorkspace.inputType;

      const t = translations[currentLang];

      if (["expense", "income", "balance"].includes(inputType)) {
        ScrollToSelectItem(accountSelector.querySelector(".primary-col"), t[subWorkspace[inputType].accountInfo.type]);
        ScrollToSelectItem(accountSelector.querySelector(".secondary-col"), `${subWorkspace[inputType].accountInfo.account.name} (${subWorkspace[inputType].accountInfo.account.currency})`, subWorkspace[inputType].accountInfo.account.id);
      }

      if (inputType === "transfer") {
        ScrollToSelectItem(accountSelector.querySelector(".primary-col"), `${subWorkspace[inputType].fromAccountInfo.account.name} (${subWorkspace[inputType].fromAccountInfo.account.currency})`, subWorkspace[inputType].fromAccountInfo.account.id);
        ScrollToSelectItem(accountSelector.querySelector(".secondary-col"), `${subWorkspace[inputType].toAccountInfo.account.name} (${subWorkspace[inputType].toAccountInfo.account.currency})`, subWorkspace[inputType].toAccountInfo.account.id);
      }
    };
  });

document.querySelectorAll(".selector-button[data-type='subject']")
  .forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      prevLastButton = lastButton; // keep track of the previous button pressed
      lastButton = btn;

      const sel = showSelector('subject');

      const manageLabelsBtn = document.getElementById("selector-manage-subject-btn");
      manageLabelsBtn.onclick = f => {
        f.stopPropagation();

        sel.style.transform = 'translateY(120%)';
        openSelector = null;
        prepareRepoTabs('manage-labels', 'subjects', translations[currentLang].manageSubjects);
      };

      ScrollToSelectItem(subjectSelector.querySelector(".subject-col"), btn.textContent);
    };
  });

document.querySelectorAll(".selector-button[data-type='collection']")
  .forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      prevLastButton = lastButton; // keep track of the previous button pressed
      lastButton = btn;

      const sel = showSelector('collection')

      const manageLabelsBtn = document.getElementById("selector-manage-collection-btn");
      manageLabelsBtn.onclick = f => {
        f.stopPropagation();

        sel.style.transform = 'translateY(120%)';
        openSelector = null;
        prepareRepoTabs('manage-labels', 'collections', translations[currentLang].manageCollections);
      };

      ScrollToSelectItem(collectionSelector.querySelector(".collection-col"), btn.textContent);
    };
  });

/* Close when clicking outside */
document.addEventListener("click", e => {
  if (!openSelector) return; // nothing open → do nothing

  // Ignore clicks on tab buttons for closing selector
  if (e.target.closest(".tab-btn")) {
    return; // IMPORTANT: do not close amount selector when switching tabs
  }

  const sel = document.getElementById(openSelector + "-selector");
  if (sel && !sel.contains(e.target)) {
    // Click was outside the currently open selector
    closeSelector();
  }
});

const updateBtns = document.querySelectorAll(".update-code-button");

updateBtns.forEach(btn => {
  btn.addEventListener("click", () => {
    const title = {
      en: "Update App or Reset Service Worker",
      zh: "更新应用或重置Service Worker"
    }[currentLang];

    const message = {
      en: `If the app behaves unexpectedly, you can try <strong>updating</strong> the app or <strong>unregistering</strong> the Service Worker.<br><br>
          The Service Worker enables offline access. Once the device is online, the app will automatically re-register the Service Worker and recache the required resources.<br><br>
          The app will restart after <strong>updating</strong> or <strong>unregistering</strong>.`,

      zh: `如果应用出现异常行为，你可以尝试<strong>更新</strong>应用或<strong>注销</strong> Service Worker。<br><br>
          Service Worker 提供离线访问功能。设备联网后，应用会自动重新注册 Service Worker 并重新缓存所需资源。<br><br>
          应用在<strong>更新</strong>或<strong>注销</strong>后会自动重新启动。`
    }[currentLang];

    showPopupWindow({
      title,
      message,
      buttons: [
        {
          text: {
            en: "Update",
            zh: "更新"
          }[currentLang],
          onClick: () => {
            if (navigator.serviceWorker.controller) {
              navigator.serviceWorker.controller.postMessage({ type: "UPDATE_CACHE" });
              alert({
                en: "Update finished. Restarting the app…",
                zh: "更新完成，应用将重新启动…"
              }[currentLang]);
            }

            const url = new URL(location.href);
            url.searchParams.set("v", Date.now());
            location.href = url.toString();
          }
        },
        {
          text: {
            en: "Unregister SW",
            zh: "注销 Service Worker"
          }[currentLang],
          onClick: () => {
            window.location.href = "/sw-kill.html";
            window.location.href = "/";
            alert({
              en: "Service Worker removed. Restarting the app…",
              zh: "Service Worker 已注销，应用将重新启动…"
            }[currentLang]);
            return
          }
        },
        {
          text: {
            en: "Cancel",
            zh: "取消"
          }[currentLang],
          primary: true,
          onClick: () => {
            /* popup auto closes */
          }
        }
      ],
      onOutsideClick: (overlay) => { overlay.remove(); } // simply remove overlay
    });
  });
});

function inventoryItemQuantity(item) {
  const match = String(item.price ?? item.item_total ?? "").trim().match(/^[×xX]\s*(\d+)$/);
  const quantity = match ? Number(match[1]) : 1;
  return Number.isSafeInteger(quantity) && quantity > 0 ? quantity : 1;
}

function inventoryItemSignature(item) {
  return JSON.stringify([String(item.name || ""), String(item.unitPrice ?? item.unit_price ?? ""),
    String(item.price ?? item.item_total ?? "")]);
}

function inventoryPrice(raw, name) {
  const match = String(raw ?? "").trim().match(/^\$?\s*(\d+(?:\.\d+)?|\.\d+)\s*(?:\/\s*([a-zA-Z]+))?$/);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  const spec = String(name).match(/\b\d+(?:\.\d+)?\s*(?:kg|g|lb|oz|ml|l)\b/i);
  const unit = match[2] ? match[2].toLowerCase() : spec ? `each:${spec[0].replace(/\s+/g, "").toLowerCase()}` : "each";
  return { amount, unit };
}

function inventoryData(settings) {
  if (settings.inventory === undefined) return { products: [] };
  if (!settings.inventory || !Array.isArray(settings.inventory.products)) throw new Error("Invalid inventory data");
  return settings.inventory;
}

function resolveInventoryBatches(entries, inventory) {
  const resolved = new Map(), owners = new Map();
  const productIds = new Set(), batchIds = new Set(), useIds = new Set();
  for (const product of inventory.products) {
    if (!product || typeof product.id !== "string" || typeof product.name !== "string" ||
        !Array.isArray(product.batches) || !Array.isArray(product.uses) || productIds.has(product.id)) throw new Error("Invalid inventory product");
    productIds.add(product.id);
    for (const use of product.uses) {
      if (!use || typeof use.id !== "string" || useIds.has(use.id) ||
          typeof use.batchId !== "string" || !product.batches.some(batch => batch?.id === use.batchId) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(use.startDate) ||
          (use.endDate !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(use.endDate) || use.startDate > use.endDate)) ||
          (use.purchasePrice !== undefined && typeof use.purchasePrice !== "string") ||
          (use.purchaseCurrency !== undefined && typeof use.purchaseCurrency !== "string") ||
          (use.purchaseName !== undefined && typeof use.purchaseName !== "string")) throw new Error("Invalid inventory usage");
      useIds.add(use.id);
    }
    for (const batch of product.batches) {
      if (!batch || typeof batch.id !== "string" || typeof batch.entryId !== "string" ||
          typeof batch.signature !== "string" || typeof batch.sourceName !== "string" ||
          typeof batch.nameUnique !== "boolean" || !Number.isInteger(batch.itemIndex) || batch.itemIndex < 0 ||
          batchIds.has(batch.id) ||
          (batch.quantityOverride !== null && (!Number.isSafeInteger(batch.quantityOverride) || batch.quantityOverride < 0)) ||
          (batch.priceOverride !== null && typeof batch.priceOverride !== "string") ||
          (batch.deletedFinishedCount !== undefined &&
            (!Number.isSafeInteger(batch.deletedFinishedCount) || batch.deletedFinishedCount < 0))) {
        throw new Error("Invalid inventory batch");
      }
      batchIds.add(batch.id);
      const entry = entries[batch.entryId];
      const items = entry?.type === "expense" && Array.isArray(entry.items) ? entry.items : [];
      const exact = items.map((item, index) => ({ item, index }))
        .filter(({ item }) => item && typeof item === "object" && inventoryItemSignature(item) === batch.signature);
      let candidate = exact.length === 1 ? exact[0] : exact.find(({ index }) => index === batch.itemIndex);
      if (!candidate && exact.length === 0 && batch.nameUnique) {
        const signature = JSON.parse(batch.signature);
        if (!Array.isArray(signature) || typeof signature[0] !== "string") throw new Error("Invalid inventory batch signature");
        const sourceName = signature[0].trim().toLowerCase();
        const named = items.map((item, index) => ({ item, index }))
          .filter(({ item }) => item && typeof item === "object" && String(item.name || "").trim().toLowerCase() === sourceName);
        if (named.length === 1 && named[0].index === batch.itemIndex) candidate = named[0];
      }
      if (!candidate) {
        resolved.set(batch.id, null);
        continue;
      }
      const key = JSON.stringify([batch.entryId, candidate.index]);
      const result = { ...candidate, entry, key };
      resolved.set(batch.id, result);
      if (!owners.has(key)) owners.set(key, []);
      owners.get(key).push(batch.id);
    }
  }
  for (const ids of owners.values()) {
    if (ids.length > 1) ids.forEach(id => resolved.set(id, null));
  }
  return resolved;
}

function inventoryBatchState(batch, product, resolved) {
  const source = resolved.get(batch.id);
  if (!source) return { batch, source: null, remaining: 0, available: 0, invalid: true };
  const uses = product.uses.filter(use => use.batchId === batch.id);
  const finished = uses.filter(use => use.endDate !== null).length + (batch.deletedFinishedCount ?? 0);
  const inUse = uses.filter(use => use.endDate === null).length;
  const used = finished + inUse;
  const quantity = inventoryItemQuantity(source.item);
  return { batch, source, quantity, used, finished, inUse,
    remaining: Math.max(0, quantity - used), available: Math.max(0, quantity - used),
    invalid: used > quantity };
}

function inventorySummary(product, resolved) {
  const batches = product.batches.map(batch => inventoryBatchState(batch, product, resolved));
  const remaining = batches.reduce((sum, batch) => sum + batch.remaining, 0);
  return { batches, remaining };
}

function inventoryNextBatch(product, resolved) {
  const states = inventorySummary(product, resolved).batches;
  if (states.some(state => state.invalid)) throw new Error("Inventory has unresolved or overused batches");
  const available = states.filter(state => state.available > 0);
  if (!available.length || available.some(state => !/^\d{4}-\d{2}-\d{2}/.test(state.source.entry.transactionTime || ""))) {
    throw new Error("No available stock or missing purchase dates");
  }
  available.sort((a, b) => String(a.source.entry.transactionTime).localeCompare(String(b.source.entry.transactionTime)) ||
    a.batch.entryId.localeCompare(b.batch.entryId) || a.batch.itemIndex - b.batch.itemIndex);
  return available[0].batch;
}

function startInventoryUse(product, resolved, startDate, id) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw new Error("Invalid start date");
  if (product.uses.some(use => use.endDate === null)) throw new Error("Inventory item is already in use");
  const batch = inventoryNextBatch(product, resolved);
  const source = resolved.get(batch.id);
  product.uses.push({
    id, batchId: batch.id, startDate, endDate: null,
    purchaseName: String(source.item.name || ""),
    purchasePrice: String(source.item.unitPrice ?? source.item.unit_price ?? ""),
    purchaseCurrency: String(source.entry.currency || "")
  });
}

function finishInventoryUse(product, id, endDate) {
  const use = product.uses.find(item => item.id === id);
  if (!use || use.endDate !== null) throw new Error("Inventory item is not in use");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < use.startDate) throw new Error("Invalid finish date");
  use.endDate = endDate;
}

function cancelInventoryUse(product, id) {
  const index = product.uses.findIndex(item => item.id === id);
  if (index < 0 || product.uses[index].endDate !== null) throw new Error("Inventory item is not in use");
  product.uses.splice(index, 1);
}

function validInventoryDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
}

function editInventoryUse(product, id, startDate, endDate) {
  const use = product.uses.find(item => item.id === id);
  if (!use || use.endDate === null) throw new Error("Inventory usage is not finished");
  if (!validInventoryDate(startDate) || !validInventoryDate(endDate) || endDate < startDate) {
    throw new Error("Invalid usage dates");
  }
  use.startDate = startDate;
  use.endDate = endDate;
}

function deleteInventoryUse(product, id) {
  const index = product.uses.findIndex(item => item.id === id);
  if (index < 0 || product.uses[index].endDate === null) throw new Error("Inventory usage is not finished");
  const batch = product.batches.find(item => item.id === product.uses[index].batchId);
  if (!batch) throw new Error("Inventory batch no longer exists");
  const count = batch.deletedFinishedCount === undefined ? 0 : batch.deletedFinishedCount;
  if (!Number.isSafeInteger(count) || count < 0 || count === Number.MAX_SAFE_INTEGER) {
    throw new Error("Invalid deleted usage count");
  }
  batch.deletedFinishedCount = count + 1;
  product.uses.splice(index, 1);
}

function restoreInventoryUse(product, id) {
  const use = product.uses.find(item => item.id === id);
  if (!use || use.endDate === null) throw new Error("Inventory usage is not finished");
  product.uses = product.uses.filter(item => item.endDate !== null);
  use.endDate = null;
}

function ledgerItemSearch(entries, query, itemMap) {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  let candidates;
  if (itemMap === undefined) {
    candidates = Object.entries(entries || {}).map(([entryId, entry]) => ({ entryId, entry }));
  } else {
    const indexedNames = new Map();
    for (const [name, entryIds] of Object.entries(itemMap)) {
      if (!name.toLowerCase().includes(needle)) continue;
      if (!Array.isArray(entryIds)) throw new Error("Invalid ledger item index");
      for (const entryId of entryIds) {
        if (!indexedNames.has(entryId)) indexedNames.set(entryId, new Set());
        indexedNames.get(entryId).add(name);
      }
    }
    candidates = [...indexedNames].map(([entryId, names]) => ({ entryId, entry: entries?.[entryId], names }));
  }
  const matches = [];
  for (const { entryId, entry, names } of candidates) {
    if (entry?.type !== "expense" || !Array.isArray(entry.items)) continue;
    entry.items.forEach((item, itemIndex) => {
      if (item && typeof item === "object" &&
          String(item.name || "").toLowerCase().includes(needle) &&
          (!names || names.has(String(item.name || "").trim()))) matches.push({ entryId, entry, item, itemIndex });
    });
  }
  return matches.sort((a, b) => String(b.entry.transactionTime || "").localeCompare(String(a.entry.transactionTime || "")));
}

function lowestLedgerPrices(entries, query) {
  const prices = new Map(), unpriced = [];
  for (const match of ledgerItemSearch(entries, query)) {
    const name = String(match.item.name || "").trim();
    const price = inventoryPrice(match.item.unitPrice ?? match.item.unit_price, name);
    if (!price || !match.entry.currency) {
      unpriced.push(match);
      continue;
    }
    const key = JSON.stringify([name.toLowerCase(), match.entry.currency, price.unit]);
    const previous = prices.get(key);
    if (!previous || price.amount < previous.price.amount) prices.set(key, { ...match, name, price });
  }
  return { prices: [...prices.values()].sort((a, b) => a.name.localeCompare(b.name)), unpriced };
}

function inventoryUsageDetails(use, batch, resolved) {
  const source = resolved.get(batch.id);
  const price = source
    ? String(source.item.unitPrice ?? source.item.unit_price ?? "")
    : String(use.purchasePrice ?? batch.priceOverride ?? "");
  const currency = source ? String(source.entry.currency ?? "") : String(use.purchaseCurrency ?? "");
  const start = Date.parse(`${use.startDate}T00:00:00Z`);
  const end = Date.parse(`${use.endDate}T00:00:00Z`);
  const validDate = (time, date) => Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
  const days = validDate(start, use.startDate) && validDate(end, use.endDate) && end >= start
    ? (end - start) / 86400000 + 1 : null;
  const parsed = inventoryPrice(price, "");
  const dailyPrice = days !== null && parsed?.unit === "each" ? (parsed.amount / days).toFixed(2) : null;
  return { price, currency, days, dailyPrice };
}

function renderLedgerPriceHistory(repoId, query) {
  const box = document.getElementById("historyBox");
  box.replaceChildren();
  if (!query.trim()) return;
  const { prices, unpriced } = lowestLedgerPrices(localLedgerDataMap[repoId], query);
  if (!prices.length && !unpriced.length) {
    box.textContent = currentLang === "zh" ? "没有匹配的账目商品" : "No matching ledger items";
    return;
  }
  for (const record of prices) {
    const unit = record.price.unit.startsWith("each:")
      ? `${record.price.unit.slice(5)}/each` : record.price.unit;
    const line = document.createElement("div");
    line.textContent = `${record.name} · ${record.entry.currency} ${record.price.amount}/${unit} · ${record.entry.merchant || "—"} · ${record.entry.transactionTime || "—"}`;
    box.appendChild(line);
  }
  if (unpriced.length) {
    const warning = document.createElement("div");
    warning.textContent = currentLang === "zh"
      ? `${unpriced.length} 条记录缺少可比较的单价或币种，未计入最低价。`
      : `${unpriced.length} records have no comparable unit price or currency and are excluded.`;
    box.appendChild(warning);
  }
}

let inventoryUI = { repoId: null, targetId: null, fallbackTargetId: null, query: "" };
const inventoryExpanded = new Set();
const inventoryHistoryExpanded = new Set();
let inventorySaving = false;

function inventoryElement(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function inventoryToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function inventoryMessage(zh, en, type = "error") {
  showStatusMessage(currentLang === "zh" ? zh : en, type, 6000);
}

async function saveInventory(repoId, mutate) {
  if (inventorySaving) {
    inventoryMessage("正在保存库存，请稍候。", "Inventory is being saved. Please wait.");
    return false;
  }
  inventorySaving = true;
  const settings = settingsMap[repoId];
  const previous = settings.inventory;
  const previousUpdated = settings.updatedAt;
  let savedLocally = false;
  try {
    const next = JSON.parse(JSON.stringify(inventoryData(settings)));
    mutate(next);
    settings.inventory = next;
    settings.updatedAt = nextSyncTimestamp(settings.updatedAt ?? 0);
    try {
      await saveLocalJsonData("ledger-settings.json", settingsMap);
      savedLocally = true;
    } catch (error) {
      settings.inventory = previous;
      settings.updatedAt = previousUpdated;
      throw error;
    }
    queueSyncChange({ repoId }, "更新库存", "Updated inventory");
    return true;
  } catch (error) {
    console.error("Failed to update inventory:", error);
    if (savedLocally) return true;
    inventoryMessage("库存保存失败，请检查本地数据和存储。", "Could not save inventory. Check local data and storage.");
    return false;
  } finally {
    inventorySaving = false;
  }
}

function inventoryLabeledInput(label, input) {
  const wrapper = inventoryElement("label", undefined, "inventory-field");
  wrapper.append(inventoryElement("span", label), input);
  return wrapper;
}

function inventoryUsageSummary({ currency, days, dailyPrice }, inProgress = false, futureStart = false) {
  const line = inventoryElement("span", undefined, "inventory-usage-summary");
  const currencyLabel = currency || (currentLang === "zh" ? "币种未记录" : "Currency not recorded");
  const dayLabel = futureStart ? (currentLang === "zh" ? "尚未到开始日期" : "Start date is in the future")
    : days === null ? (currentLang === "zh" ? "使用天数不可用" : "Duration unavailable")
      : currentLang === "zh" ? `${inProgress ? "" : "共使用 "}${days} 天`
        : `${days} ${days === 1 ? "day" : "days"}${inProgress ? " used" : " total"}`;
  line.append(inventoryElement("span", `${dayLabel} · ${currentLang === "zh" ? "日均" : "Daily"} `),
    inventoryElement("span", currencyLabel, "inventory-currency"),
    inventoryElement("span", ` ${dailyPrice ?? "—"}`));
  if (dailyPrice === null) line.title = futureStart
    ? (currentLang === "zh" ? "尚未到开始日期，暂不能计算日均价格。" : "Daily price is unavailable before the start date.")
    : (currentLang === "zh" ? "日期无效或单价不是可计算的每件价格。" : "Dates are invalid or the unit price cannot be calculated per item.");
  return line;
}

function inventoryButton(zh, en, action, variant = "") {
  const button = inventoryElement("button", currentLang === "zh" ? zh : en);
  button.type = "button";
  if (variant) button.classList.add(`inventory-button-${variant}`);
  button.onclick = action;
  return button;
}

function setInventoryActionsVisible(row, actions, visible) {
  row.classList.toggle("show-actions", visible);
  actions.inert = !visible;
}

function attachInventorySwipeActions(row, actions, label) {
  actions.inert = true;
  const setVisible = visible => setInventoryActionsVisible(row, actions, visible);
  row.addEventListener("contextmenu", event => {
    if (event.target.closest("input, label")) return;
    event.preventDefault();
    setVisible(true);
  });
  row.tabIndex = 0;
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", label);
  row.addEventListener("keydown", event => {
    if (event.key === "Escape" && row.classList.contains("show-actions")) {
      setVisible(false);
      row.focus();
    } else if (event.target === row && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      setVisible(true);
      actions.children[0].focus();
    }
  });
  let startX;
  attachMobileGesture(row, {
    allowNativeControls: true,
    dragMode: "immediate",
    dragDirection: "horizontal",
    mouseDrag: true,
    passThroughClick: true,
    canDrag: event => !event.target.closest("input, label, button:not(.inventory-ledger-link)"),
    onDragStart: (event, element, x) => {
      element._scrolling = false;
      startX = x;
    },
    onDragEnd: event => {
      const endX = event.changedTouches?.[0]?.clientX ?? event.clientX;
      if (event.type !== "touchcancel" && startX !== undefined && Number.isFinite(endX)) {
        if (startX - endX > 40) setVisible(true);
        else if (startX - endX < -40) setVisible(false);
      }
      startX = undefined;
    }
  });
  return setVisible;
}

function inventoryLedgerLine(item, entry) {
  const content = inventoryElement("span", undefined, "inventory-ledger-line");
  content.appendChild(inventoryElement("span", renderEntryItemLine(item), "inventory-ledger-item"));
  const date = String(entry.transactionTime || "").split(" ")[0];
  content.appendChild(inventoryElement("span", [date, entry.merchant].filter(Boolean).join(" · ") || "—", "inventory-ledger-meta"));
  return content;
}

function inventoryLedgerButton(repoId, entryId) {
  const link = inventoryElement("a", undefined, "inventory-ledger-link");
  link.href = "#";
  link.onclick = event => {
    event.preventDefault();
    if (!localLedgerDataMap[repoId]?.[entryId]) {
      return inventoryMessage("原账目已不存在。", "The original entry no longer exists.");
    }
    showPage("transaction", translations[currentLang].edit, {
      mode: "loadExistingEntry", repoId, transactionId: entryId
    });
  };
  return link;
}

function renderInventoryPage() {
  const repoId = String(selectedRepos.activeLedgerRepo.id);
  if (inventoryUI.repoId !== repoId) {
    inventoryUI = { repoId, targetId: null, fallbackTargetId: null, query: "" };
    inventoryExpanded.clear();
    inventoryHistoryExpanded.clear();
  }
  const entries = localLedgerDataMap[repoId];
  const settings = settingsMap[repoId];
  if (!entries || !settings) throw new Error("Inventory ledger is unavailable");
  const inventory = inventoryData(settings);
  const resolved = resolveInventoryBatches(entries, inventory);
  const fallbackTarget = inventory.products.find(product => product.id === inventoryUI.fallbackTargetId);
  if (!fallbackTarget) inventoryUI.fallbackTargetId = null;
  let target = inventory.products.find(product => product.id === inventoryUI.targetId);
  if (inventoryUI.targetId !== null && !target) {
    target = fallbackTarget;
    inventoryUI.targetId = target ? target.id : null;
  }
  const root = document.getElementById("inventory-content");
  root.replaceChildren();

  const searchSection = inventoryElement("section", undefined, "inventory-section inventory-search-section");
  const search = document.createElement("input");
  search.type = "search";
  search.value = inventoryUI.query;
  search.placeholder = currentLang === "zh" ? "搜索商品名称" : "Search item names";
  search.setAttribute("aria-label", search.placeholder);
  searchSection.appendChild(search);
  const destination = document.createElement("select");
  destination.setAttribute("aria-label", currentLang === "zh" ? "添加方式" : "Add to inventory");
  const newOption = inventoryElement("option", currentLang === "zh" ? "新增物品" : "Create new item");
  newOption.value = "";
  destination.appendChild(newOption);
  for (const product of inventory.products) {
    const option = inventoryElement("option", currentLang === "zh"
      ? `加入已有物品：${product.name}` : `Add to existing item: ${product.name}`);
    option.value = `product:${product.id}`;
    destination.appendChild(option);
  }
  destination.value = target ? `product:${target.id}` : "";
  destination.onchange = () => {
    const selected = inventory.products.find(product => `product:${product.id}` === destination.value);
    inventoryUI.targetId = selected ? selected.id : null;
  };
  searchSection.appendChild(destination);
  const results = inventoryElement("div", undefined, "inventory-results");
  searchSection.appendChild(results);
  const addButton = inventoryButton("添加所选", "Add selected", async () => {
    const selected = [...results.querySelectorAll("input[type=checkbox]:checked:not(:disabled)")];
    if (!selected.length) {
      inventoryMessage("请先选择购买记录。", "Select purchases first.");
      return;
    }
    const selectedTargetId = inventoryUI.targetId;
    const query = search.value;
    const name = query.trim();
    if (selectedTargetId === null && !name) {
      inventoryMessage("请输入商品名称。", "Enter an item name.");
      return;
    }
    const refs = selected.map(box => ({ entryId: box.dataset.entryId, index: Number(box.dataset.itemIndex), signature: box.dataset.signature }));
    let savedTargetId;
    const saved = await saveInventory(repoId, data => {
      let product = selectedTargetId !== null && data.products.find(item => item.id === selectedTargetId);
      if (selectedTargetId !== null && !product) throw new Error("Inventory item no longer exists");
      if (!product) {
        product = { id: crypto.randomUUID(), name, batches: [], uses: [] };
        data.products.push(product);
      }
      savedTargetId = product.id;
      const currentResolved = resolveInventoryBatches(localLedgerDataMap[repoId], data);
      const used = new Set([...currentResolved.values()].filter(Boolean).map(source => source.key));
      for (const ref of refs) {
        const entry = localLedgerDataMap[repoId]?.[ref.entryId];
        const item = entry?.type === "expense" ? entry.items?.[ref.index] : null;
        const key = JSON.stringify([ref.entryId, ref.index]);
        if (!item || inventoryItemSignature(item) !== ref.signature || used.has(key)) throw new Error("Selected purchase is unavailable or already added");
        const sourceName = String(item.name || "").trim();
        const nameUnique = entry.items.filter(candidate => candidate && typeof candidate === "object" &&
          String(candidate.name || "").trim().toLowerCase() === sourceName.toLowerCase()).length === 1;
        product.batches.push({ id: crypto.randomUUID(), entryId: ref.entryId, itemIndex: ref.index,
          signature: inventoryItemSignature(item), sourceName, nameUnique,
          quantityOverride: null, priceOverride: null });
        used.add(key);
      }
    });
    if (saved) {
      if (inventoryUI.query === query && inventoryUI.targetId === selectedTargetId) {
        inventoryUI.targetId = savedTargetId;
      }
      renderInventoryPage();
    }
  }, "primary");
  searchSection.appendChild(addButton);
  root.appendChild(searchSection);

  function updateDestination() {
    inventoryUI.query = search.value;
    const name = search.value.trim().toLowerCase();
    const matchesName = product => product.name.trim().toLowerCase() === name;
    const matchingProduct = name && (fallbackTarget && matchesName(fallbackTarget)
      ? fallbackTarget : inventory.products.find(matchesName));
    const selected = matchingProduct || fallbackTarget;
    inventoryUI.targetId = selected ? selected.id : null;
    destination.value = selected ? `product:${selected.id}` : "";
  }

  function renderResults() {
    inventoryUI.query = search.value;
    results.replaceChildren();
    const linked = new Set([...resolved.values()].filter(Boolean).map(source => source.key));
    const matches = ledgerItemSearch(entries, search.value, settings.items ?? {})
      .filter(match => !linked.has(JSON.stringify([match.entryId, match.itemIndex])));
    if (!search.value.trim()) return;
    if (!matches.length) {
      results.appendChild(inventoryElement("p", currentLang === "zh" ? "没有可添加的账目商品。" : "No ledger items available to add."));
      return;
    }
    for (const match of matches) {
      const row = inventoryElement("label", undefined, "inventory-search-result");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.dataset.entryId = match.entryId;
      checkbox.dataset.itemIndex = String(match.itemIndex);
      checkbox.dataset.signature = inventoryItemSignature(match.item);
      checkbox.onchange = () => {
        search.value = String(match.item.name || "").trim();
        updateDestination();
      };
      row.append(checkbox, inventoryLedgerLine(match.item, match.entry));
      results.appendChild(row);
    }
  }
  search.oninput = () => {
    updateDestination();
    renderResults();
  };
  renderResults();

  const list = inventoryElement("section", undefined, "inventory-section");
  list.appendChild(inventoryElement("h3", currentLang === "zh" ? "库存" : "Inventory"));
  if (!inventory.products.length) list.appendChild(inventoryElement("p", currentLang === "zh" ? "暂无库存物品。" : "No inventory items."));
  for (const product of inventory.products) renderInventoryProduct(list, repoId, product, resolved);
  root.appendChild(list);
}

function renderInventoryProduct(container, repoId, product, resolved) {
  const card = inventoryElement("article", undefined, "inventory-card");
  const summary = inventorySummary(product, resolved);
  const title = inventoryElement("div", undefined, "inventory-card-title");
  const originalName = product.name;
  const nameText = inventoryElement("strong", product.name);
  const nameInput = inventoryElement("input", undefined, "inventory-title-input");
  nameInput.type = "text";
  nameInput.value = product.name;
  nameInput.setAttribute("aria-label", currentLang === "zh" ? "库存物品名称" : "Inventory item name");
  title.append(nameText, nameInput);
  const titleActions = inventoryElement("div", undefined, "inventory-title-actions");
  const addPurchaseButton = inventoryButton("+", "+", () => {
    inventoryUI.targetId = product.id;
    inventoryUI.fallbackTargetId = product.id;
    inventoryUI.query = product.name;
    renderInventoryPage();
    document.querySelector("#inventory-content input[type=search]")?.focus();
  }, "add");
  addPurchaseButton.setAttribute("aria-label", currentLang === "zh" ? `添加${product.name}购买记录` : `Add purchases for ${product.name}`);
  titleActions.appendChild(addPurchaseButton);
  const details = inventoryElement("div", undefined, "inventory-details");
  details.id = `inventory-details-${product.id}`;
  details.hidden = !inventoryExpanded.has(product.id);
  nameText.hidden = !details.hidden;
  nameInput.hidden = details.hidden;
  const expandButton = inventoryButton("", "", () => {
    details.hidden = !details.hidden;
    nameText.hidden = !details.hidden;
    nameInput.hidden = details.hidden;
    if (details.hidden) inventoryExpanded.delete(product.id);
    else inventoryExpanded.add(product.id);
    expandButton.setAttribute("aria-expanded", String(!details.hidden));
    expandButton.setAttribute("aria-label", currentLang === "zh"
      ? `${details.hidden ? "展开" : "收起"}${product.name}详情`
      : `${details.hidden ? "Expand" : "Collapse"} details for ${product.name}`);
  }, "expand");
  expandButton.setAttribute("aria-controls", details.id);
  expandButton.setAttribute("aria-expanded", String(!details.hidden));
  expandButton.setAttribute("aria-label", currentLang === "zh"
    ? `${details.hidden ? "展开" : "收起"}${product.name}详情`
    : `${details.hidden ? "Expand" : "Collapse"} details for ${product.name}`);
  titleActions.appendChild(expandButton);
  const saveButton = inventoryButton("保存", "Save", async () => {
    const name = nameInput.value.trim();
    if (!name) return inventoryMessage("请输入库存物品名称。", "Enter an inventory item name.");
    if (name === originalName) return;
    if (await saveInventory(repoId, data => {
      const currentProduct = data.products.find(item => item.id === product.id);
      if (!currentProduct) throw new Error("Inventory item no longer exists");
      if (currentProduct.name !== originalName) throw new Error("Inventory name changed while editing");
      currentProduct.name = name;
    })) renderInventoryPage();
  }, "primary");
  title.appendChild(titleActions);
  card.appendChild(title);
  const unresolved = summary.batches.some(batch => batch.invalid);
  card.appendChild(inventoryElement("p", `${currentLang === "zh" ? "剩余库存" : "Remaining"}: ${summary.remaining}${unresolved ? (currentLang === "zh" ? "（部分记录需处理）" : " (records need attention)") : ""}`));

  const batchList = inventoryElement("div", undefined, "inventory-batches");
  const sortedBatches = [...summary.batches].sort((a, b) => {
    const timeA = String(localLedgerDataMap[repoId]?.[a.batch.entryId]?.transactionTime || "");
    const timeB = String(localLedgerDataMap[repoId]?.[b.batch.entryId]?.transactionTime || "");
    const validA = validInventoryDate(timeA.slice(0, 10));
    const validB = validInventoryDate(timeB.slice(0, 10));
    if (validA !== validB) return validA ? -1 : 1;
    if (!validA) return 0;
    return timeA.localeCompare(timeB) || a.batch.entryId.localeCompare(b.batch.entryId) ||
      a.batch.itemIndex - b.batch.itemIndex;
  });
  for (const state of sortedBatches) {
    if (!state.invalid && state.remaining === 0 && state.finished > 0 && state.inUse === 0) continue;
    const { batch, source } = state;
    const row = inventoryElement("div", undefined, "inventory-batch");
    const content = inventoryElement("div", undefined, "inventory-batch-content");
    const actions = inventoryElement("div", undefined, "inventory-batch-actions");
    if (!source) {
      content.appendChild(inventoryElement("p", `${batch.sourceName} · ${currentLang === "zh" ? "账目已删除或商品行无法唯一匹配，请删除此关联后重新添加。" : "Entry deleted or item cannot be matched uniquely. Remove this link and add it again."}`, "inventory-warning"));
    } else {
      const link = inventoryLedgerButton(repoId, batch.entryId);
      const date = String(source.entry.transactionTime || "").split(" ")[0];
      const merchant = String(source.entry.merchant || "").trim();
      const price = String(source.item.unitPrice ?? source.item.unit_price ?? "").trim();
      const currency = String(source.entry.currency ?? "").trim();
      link.append(
        inventoryElement("span", `${[date || "—", merchant].filter(Boolean).join(" · ")} · ${currentLang === "zh" ? "单价" : "Unit price"} `),
        inventoryElement("span", currency || (currentLang === "zh" ? "币种未记录" : "Currency not recorded"), "inventory-currency"),
        inventoryElement("span", ` ${price || (currentLang === "zh" ? "未记录" : "Not recorded")}`));
      const linkLine = inventoryElement("div", undefined, "inventory-batch-summary");
      const purchase = inventoryElement("span", undefined, "inventory-batch-purchase");
      const counts = inventoryElement("span", `${currentLang === "zh" ? "剩余" : "Remaining"}: ${state.remaining} · ${currentLang === "zh" ? "已使用" : "Used"}: ${state.used}`, "inventory-batch-counts");
      purchase.appendChild(link);
      if (state.inUse) purchase.appendChild(inventoryElement("span", currentLang === "zh" ? "使用中" : "In use", "due-warning inventory-in-use"));
      linkLine.append(purchase, counts);
      content.appendChild(linkLine);
      if (state.invalid) content.appendChild(inventoryElement("p", currentLang === "zh" ? "已使用数量超过购买数量，请检查账目中的数量。" : "Used quantity exceeds purchased quantity. Check the quantity in the ledger.", "inventory-warning"));
    }
    const removeButton = inventoryButton("移除记录", "Remove", async () => {
      const warning = currentLang === "zh"
        ? "移除此购买记录及其使用记录？此操作不能撤销。"
        : "Remove this purchase and its usage records? This cannot be undone.";
      if (!confirm(warning)) return;
      if (await saveInventory(repoId, data => {
        const current = data.products.find(item => item.id === product.id);
        if (!current) throw new Error("Inventory item no longer exists");
        current.batches = current.batches.filter(item => item.id !== batch.id);
        current.uses = current.uses.filter(use => use.batchId !== batch.id);
      })) renderInventoryPage();
    }, "danger");
    actions.appendChild(removeButton);
    row.append(content, actions);
    attachInventorySwipeActions(row, actions, currentLang === "zh"
      ? "购买记录，左滑或按回车显示移除按钮"
      : "Purchase record, swipe left or press Enter to show remove button");
    batchList.appendChild(row);
  }
  if (batchList.children.length) {
    details.appendChild(inventoryElement("strong", currentLang === "zh" ? "现有库存" : "Current stock", "inventory-batches-heading"));
  }
  details.appendChild(batchList);

  const active = product.uses.filter(use => use.endDate === null);
  if (!active.length) {
    const usage = inventoryElement("div", undefined, "inventory-controls inventory-start-controls");
    const start = document.createElement("input");
    start.type = "date";
    start.value = inventoryToday();
    usage.appendChild(inventoryLabeledInput(currentLang === "zh" ? "开始使用日期" : "Start date", start));
    usage.appendChild(inventoryButton("开始使用", "Start using", async () => {
      if (!start.value) return inventoryMessage("请填写开始使用日期。", "Enter a start date.");
      if (summary.batches.some(state => state.invalid)) {
        return inventoryMessage("请先处理无法匹配或使用数量超出的记录。", "Resolve unmatched or overused batches first.");
      }
      const available = summary.batches.filter(state => state.available > 0);
      if (!available.length) return inventoryMessage("没有可开始使用的库存。", "No stock is available to start using.");
      if (available.some(state => !/^\d{4}-\d{2}-\d{2}/.test(state.source.entry.transactionTime || ""))) {
        return inventoryMessage("购买日期缺失，无法确定先入先出顺序。", "Purchase dates are missing; FIFO order cannot be determined.");
      }
      if (await saveInventory(repoId, data => {
        const current = data.products.find(item => item.id === product.id);
        if (!current) throw new Error("Inventory item no longer exists");
        startInventoryUse(current, resolveInventoryBatches(localLedgerDataMap[repoId], data), start.value, crypto.randomUUID());
      })) renderInventoryPage();
    }, "primary"));
    card.appendChild(usage);
  }

  if (active.length) {
    const activeList = inventoryElement("div", undefined, "inventory-usage-list inventory-active-list");
    for (const use of active) {
      const item = inventoryElement("div", undefined, "inventory-usage");
      const today = inventoryToday();
      const batch = product.batches.find(item => item.id === use.batchId);
      const usageInfo = inventoryElement("div", undefined, "inventory-usage-info");
      const started = inventoryElement("span",
        `${currentLang === "zh" ? "开始使用" : "Started"}: ${use.startDate} · `, "inventory-ledger-meta");
      started.appendChild(inventoryUsageSummary(inventoryUsageDetails({ ...use, endDate: today }, batch, resolved),
        true, validInventoryDate(use.startDate) && use.startDate > today));
      usageInfo.appendChild(started);
      item.appendChild(usageInfo);
      const controls = inventoryElement("div", undefined, "inventory-controls");
      const end = document.createElement("input");
      end.type = "date";
      end.min = use.startDate;
      end.value = today < use.startDate ? use.startDate : today;
      controls.appendChild(inventoryLabeledInput(currentLang === "zh" ? "用完日期" : "Finish date", end));
      controls.appendChild(inventoryButton("用完", "Finish", async () => {
        if (!end.value || end.value < use.startDate) {
          return inventoryMessage("用完日期不能早于开始使用日期。", "Finish date cannot be before the start date.");
        }
        if (await saveInventory(repoId, data => {
          const current = data.products.find(item => item.id === product.id);
          if (!current) throw new Error("Inventory item no longer exists");
          finishInventoryUse(current, use.id, end.value);
        })) renderInventoryPage();
      }, "primary"));
      controls.appendChild(inventoryButton("取消开始", "Cancel start", async () => {
        const warning = currentLang === "zh" ? "取消这件物品的开始使用记录？" : "Cancel the start record for this item?";
        if (!confirm(warning)) return;
        if (await saveInventory(repoId, data => {
          const current = data.products.find(item => item.id === product.id);
          if (!current) throw new Error("Inventory item no longer exists");
          cancelInventoryUse(current, use.id);
        })) renderInventoryPage();
      }));
      item.appendChild(controls);
      activeList.appendChild(item);
    }
    card.appendChild(activeList);
  }

  const finished = product.uses.filter(use => use.endDate !== null)
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
  const history = inventoryElement("div", undefined, "inventory-usage-list inventory-history");
  history.id = `inventory-history-${product.id}`;
  history.hidden = !inventoryHistoryExpanded.has(product.id);
  if (!finished.length) {
    history.appendChild(inventoryElement("p", currentLang === "zh" ? "暂无使用记录。" : "No usage history."));
  } else {
    for (const use of finished) {
      const batch = product.batches.find(item => item.id === use.batchId);
      const item = inventoryElement("div", undefined, "inventory-usage inventory-history-item");
      const main = inventoryElement("div", undefined, "inventory-history-main");
      const content = inventoryElement("div", undefined, "inventory-batch-content");
      const actions = inventoryElement("div", undefined, "inventory-batch-actions");
      const link = inventoryLedgerButton(repoId, batch.entryId);
      const entry = localLedgerDataMap[repoId]?.[batch.entryId];
      const purchaseDate = String(entry?.transactionTime || "").split(" ")[0];
      const merchant = String(entry?.merchant || "").trim();
      const purchase = [`${currentLang === "zh" ? "购买日期" : "Purchase date"}: ${purchaseDate || "—"}`, merchant].filter(Boolean).join(" · ");
      const { price, currency, days, dailyPrice } = inventoryUsageDetails(use, batch, resolved);
      const currencyLabel = currency || (currentLang === "zh" ? "币种未记录" : "Currency not recorded");
      const purchaseLine = inventoryElement("span");
      const purchasePrice = inventoryElement("span");
      purchasePrice.title = currentLang === "zh" ? "购买单价" : "Purchase unit price";
      purchasePrice.append(
        inventoryElement("span", currentLang === "zh" ? "单价 " : "Unit price "),
        inventoryElement("span", currencyLabel, "inventory-currency"),
        inventoryElement("span", ` ${price.trim() || (currentLang === "zh" ? "未记录" : "Not recorded")}`));
      purchaseLine.append(inventoryElement("span", `${purchase} · `), purchasePrice);
      const usageLine = inventoryUsageSummary({ currency, days, dailyPrice });
      link.appendChild(purchaseLine);
      const usageInfo = inventoryElement("div", undefined, "inventory-usage-info");
      usageInfo.append(usageLine,
        inventoryElement("span", `${use.startDate} → ${use.endDate}`, "inventory-ledger-meta inventory-usage-dates"));
      const linkLine = inventoryElement("div");
      linkLine.appendChild(link);
      content.append(linkLine, usageInfo);
      const editor = inventoryElement("div", undefined, "inventory-history-editor");
      editor.hidden = true;
      const startInput = document.createElement("input");
      startInput.type = "date";
      startInput.value = use.startDate;
      const endInput = document.createElement("input");
      endInput.type = "date";
      endInput.value = use.endDate;
      editor.append(inventoryLabeledInput(currentLang === "zh" ? "开始日期" : "Start date", startInput),
        inventoryLabeledInput(currentLang === "zh" ? "用完日期" : "Finish date", endInput));
      const editControls = inventoryElement("div", undefined, "inventory-controls");
      editControls.appendChild(inventoryButton("保存", "Save", async () => {
        if (!validInventoryDate(startInput.value) || !validInventoryDate(endInput.value) || endInput.value < startInput.value) {
          return inventoryMessage("请填写有效日期，且用完日期不能早于开始日期。", "Enter valid dates; the finish date cannot be before the start date.");
        }
        if (await saveInventory(repoId, data => {
          const current = data.products.find(item => item.id === product.id);
          if (!current) throw new Error("Inventory item no longer exists");
          const currentUse = current.uses.find(item => item.id === use.id);
          if (!currentUse || currentUse.startDate !== use.startDate || currentUse.endDate !== use.endDate) {
            throw new Error("Inventory usage changed while editing");
          }
          editInventoryUse(current, use.id, startInput.value, endInput.value);
        })) renderInventoryPage();
      }, "primary"));
      editControls.appendChild(inventoryButton("取消", "Cancel", () => {
        startInput.value = use.startDate;
        endInput.value = use.endDate;
        editor.hidden = true;
      }));
      editor.appendChild(editControls);
      const editButton = inventoryButton("编辑", "Edit", () => {
        setVisible(false);
        editor.hidden = false;
        startInput.focus();
      });
      const deleteButton = inventoryButton("删除", "Delete", () => {
        const current = inventoryData(settingsMap[repoId]).products.find(item => item.id === product.id);
        if (!current) return inventoryMessage("库存物品已不存在。", "The inventory item no longer exists.");
        const activeIds = current.uses.filter(item => item.endDate === null).map(item => item.id).sort();
        const applyChoice = async restore => {
          if (await saveInventory(repoId, data => {
            const currentProduct = data.products.find(item => item.id === product.id);
            if (!currentProduct) throw new Error("Inventory item no longer exists");
            const currentUse = currentProduct.uses.find(item => item.id === use.id);
            if (!currentUse || currentUse.startDate !== use.startDate || currentUse.endDate !== use.endDate) {
              throw new Error("Inventory usage changed before deletion");
            }
            if (restore) {
              const currentActiveIds = currentProduct.uses.filter(item => item.endDate === null).map(item => item.id).sort();
              if (JSON.stringify(currentActiveIds) !== JSON.stringify(activeIds)) {
                throw new Error("Active inventory usage changed before restoring");
              }
              restoreInventoryUse(currentProduct, use.id);
            } else {
              deleteInventoryUse(currentProduct, use.id);
            }
          })) renderInventoryPage();
        };
        showPopupWindow({
          title: currentLang === "zh" ? "处理使用记录" : "Manage usage record",
          message: currentLang === "zh"
            ? `仅删除记录不会改变库存或当前使用中的物品，且无法撤销。撤回会恢复此物品为使用中${activeIds.length ? "，并取消当前使用中的记录" : ""}。`
            : `Deleting only the record leaves stock and the current item unchanged and cannot be undone. Restoring marks this item as in use${activeIds.length ? " and cancels the current in-use record" : ""}.`,
          buttons: [
            { text: currentLang === "zh" ? "仅删除" : "Delete Only", onClick: () => applyChoice(false) },
            { text: currentLang === "zh" ? "撤回" : "Undo", onClick: () => applyChoice(true) },
            { text: currentLang === "zh" ? "取消" : "Cancel", primary: true, onClick: () => {} }
          ],
          onOutsideClick: popup => popup.remove()
        });
      }, "danger");
      actions.append(editButton, deleteButton);
      main.append(content, actions);
      item.append(main, editor);
      const setVisible = attachInventorySwipeActions(main, actions, currentLang === "zh"
        ? "使用记录，左滑或按回车显示编辑和删除按钮"
        : "Usage record, swipe left or press Enter to show edit and delete buttons");
      history.appendChild(item);
    }
  }
  const historyButton = inventoryButton("使用记录", "Usage history", () => {
    history.hidden = !history.hidden;
    if (history.hidden) inventoryHistoryExpanded.delete(product.id);
    else inventoryHistoryExpanded.add(product.id);
    historyButton.setAttribute("aria-expanded", String(!history.hidden));
  });
  historyButton.setAttribute("aria-controls", history.id);
  historyButton.setAttribute("aria-expanded", String(!history.hidden));
  const historySection = inventoryElement("div", undefined, "inventory-history-section");
  historySection.append(historyButton, history);
  const detailActions = inventoryElement("div", undefined, "inventory-details-actions");
  detailActions.appendChild(saveButton);
  detailActions.appendChild(inventoryButton("删除库存物品", "Delete inventory item", async () => {
    const warning = currentLang === "zh" ? "删除此库存物品及其全部使用记录？账目不会删除。" : "Delete this inventory item and all its usage records? Ledger entries will not be deleted.";
    if (!confirm(warning)) return;
    if (await saveInventory(repoId, data => {
      data.products = data.products.filter(item => item.id !== product.id);
    })) renderInventoryPage();
  }, "danger"));
  details.appendChild(detailActions);
  card.append(details, historySection);
  container.appendChild(card);
}

document.getElementById("open-inventory").addEventListener("click", () => {
  inventoryUI = { repoId: null, targetId: null, fallbackTargetId: null, query: "" };
  inventoryExpanded.clear();
  inventoryHistoryExpanded.clear();
  showPage("inventory", currentLang === "zh" ? "库存管理" : "Inventory");
});

document.addEventListener("click", event => {
  const clickedActions = event.target.closest?.(".inventory-batch-actions");
  for (const row of document.querySelectorAll("#inventory-page :is(.inventory-batch, .inventory-history-main).show-actions")) {
    if (clickedActions && row.contains(clickedActions)) continue;
    setInventoryActionsVisible(row, row.querySelector(".inventory-batch-actions"), false);
  }
});

let refreshGrocerySearchData = null;

function validateGroceryData(data) {
  if (data !== null && (typeof data !== "object" || typeof data.createdAt !== "string" ||
      typeof data.lastUpdatedAt !== "string" || !data.stores ||
      typeof data.stores !== "object" || Array.isArray(data.stores))) {
    throw new Error("Invalid grocery data");
  }
}

async function syncGroceryWithCloud(repo, hasPendingChanges) {
  const repoName = repo.name;
  // keep track of sync progress
  let completed = 1;
  let total = 2;

  const localJSON = await loadLocalJsonData("grocery.json", null);
  if (hasPendingChanges && !localJSON) {
    throw new Error("Pending grocery changes have no readable local data");
  }
  const cloudJSON =
    token && !repo.skipSync
      ? await githubReadJson(repoName, "GrocerySearch.json", token)
      : null;

  validateGroceryData(localJSON);
  validateGroceryData(cloudJSON);

  const hasLocal = !!localJSON;
  const hasCloud = !!cloudJSON;

  // The grocery page creates defaults when needed.
  if (!hasLocal && !hasCloud) {
    completed++;
    updateSyncProgress(Math.round((completed / total) * 100));
    return null;
  }

  // Case 2: cloud exists, local does not → copy cloud → local
  if (hasCloud && !hasLocal) {
    assertSyncChangesUnchanged();
    await saveLocalJsonData("grocery.json", cloudJSON);
    markCloudOverwrite("grocery", true);

    completed++;
    updateSyncProgress(Math.round((completed / total) * 100));
    return cloudJSON;
  }

  // Case 3: local exists, cloud does not → copy local → cloud
  if (!hasCloud && hasLocal) {
    if (token && !repo.skipSync) await githubUploadFile(repoName, "GrocerySearch.json", localJSON, token);

    completed++;
    updateSyncProgress(Math.round((completed / total) * 100));
    return localJSON;
  }

  // Case 4: both exist → ask user which to keep

  const localObj = localJSON;
  const cloudObj = cloudJSON;

  // Compare timestamps
  const sameCreated = localObj.createdAt === cloudObj.createdAt;
  const sameUpdated = localObj.lastUpdatedAt === cloudObj.lastUpdatedAt;

  if (sameCreated && sameUpdated) {
    const differences = getSyncDifferences(localObj, cloudObj);
    if (differences.length) {
      const useCloud = await chooseSyncConflict(`${repoName} · ${currentLang === "zh" ? "购物搜索" : "Grocery search"}`, differences);
      if (useCloud) {
        assertSyncChangesUnchanged();
        await saveLocalJsonData("grocery.json", cloudObj);
        markCloudOverwrite("grocery", true);
        completed++;
        updateSyncProgress(Math.round((completed / total) * 100));
        return cloudObj;
      }
      await githubUploadFile(repoName, "GrocerySearch.json", localObj, token);
    }
    completed++;
    updateSyncProgress(Math.round((completed / total) * 100));
    return localObj;
  }

  if ((cloudObj.createdAt > localObj.createdAt) || (sameCreated && cloudObj.lastUpdatedAt > localObj.lastUpdatedAt)) {
    assertSyncChangesUnchanged();
    await saveLocalJsonData("grocery.json", cloudObj); // overwrite local data
    markCloudOverwrite("grocery", true);

    completed++;
    updateSyncProgress(Math.round((completed / total) * 100));
    return cloudObj;
  }

  if (sameCreated) {
    await githubUploadFile(repoName, "GrocerySearch.json", localObj, token);
    completed++;
    updateSyncProgress(Math.round((completed / total) * 100));
    return localObj;
  }

  const cloudCreatedStr = new Date(cloudObj.createdAt).toString();
  const localCreatedStr = new Date(localObj.createdAt).toString();

  const cloudUpdatedStr = new Date(cloudObj.lastUpdatedAt).toString();
  const localUpdatedStr = new Date(localObj.lastUpdatedAt).toString();

  const createdDiff = highlightDiff(cloudCreatedStr, localCreatedStr);
  const updatedDiff = highlightDiff(cloudUpdatedStr, localUpdatedStr);

  // Build bilingual popup text
  const title =
    currentLang === "en"
      ? "Choose Grocery Data Source"
      : "选择购物搜索数据来源";

  const message =
    (currentLang === "en"
      ? "Cloud and Local data both exist."
      : "云端和本地数据同时存在。") +
    "<br><br>" +
    `<b>${currentLang === "en" ? "Cloud repository:" : "云端仓库："}</b><br>${repoName}<br><br>` +
    `<b>${currentLang === "en" ? "Cloud created at:" : "云端创建时间："}</b><br>${createdDiff.a}<br><br>` +
    `<b>${currentLang === "en" ? "Cloud last updated:" : "云端最后更新时间："}</b><br>${updatedDiff.a}<br><br><br>` +
    `<b>${currentLang === "en" ? "Local created at:" : "本地创建时间："}</b><br>${createdDiff.b}<br><br>` +
    `<b>${currentLang === "en" ? "Local last updated:" : "本地最后更新时间："}</b><br>${updatedDiff.b}<br><br>` +

    (currentLang === "en"
      ? "Which version do you want to keep?"
      : "请选择要保留的版本：");

  const useCloud = await new Promise(resolve => {
    showPopupWindow({
      title,
      message,
      buttons: [
        {
          text: currentLang === "en" ? "Keep Cloud" : "保留云端数据",
          onClick: () => resolve(true)
        },
        {
          text: currentLang === "en" ? "Keep Local" : "保留本地数据",
          onClick: () => resolve(false)
        }
      ],
      onOutsideClick: (overlay) => {} // do nothing
    });
  });

  if (useCloud) {
    assertSyncChangesUnchanged();
    await saveLocalJsonData("grocery.json", cloudObj);
    markCloudOverwrite("grocery", true);
    
    completed++;
    updateSyncProgress(Math.round((completed / total) * 100));
    return cloudObj;
  } else {

    if (token && !repo.skipSync) await githubUploadFile(repoName, "GrocerySearch.json", localObj, token);

    completed++;
    updateSyncProgress(Math.round((completed / total) * 100));
    return localObj;
  }
}

async function RenderGrocerySearch() {
  const repo = selectedRepos.activeLedgerRepo;
  const pendingGrocery = readPendingChanges().find(change => change.scope === "grocery");
  if (pendingGrocery && pendingGrocery.repoId !== String(repo.id)) {
    refreshGrocerySearchData = null;
    document.getElementById("storeItemList").replaceChildren();
    document.getElementById("searchResults").replaceChildren();
    document.getElementById("historyBox").replaceChildren();
    document.getElementById("itemBox").oninput = null;
    document.getElementById("manage-btn-headerbar").style.display = "none";
    showStatusMessage(currentLang === "zh"
      ? "购物搜索有其他账本的待同步改动，请先同步后再切换账本使用。"
      : "Grocery search has unsynced changes for another ledger. Sync them before using another ledger.", "error", 10000);
    return;
  }

  const Websites = { // initialize this list for the first time. After that, users can tweak the links themselves.
    "Flipp": { searchURL1: "https://flipp.com/search/", searchURL2: "", items: [] },
    "Sobeys": { searchURL1: "https://www.sobeys.com/?query=", searchURL2: "&tab=products&sort=Price%3A+Low+to+High&itemsPerPage=100", items: [] },
    "Food Basics": { searchURL1: "https://www.foodbasics.ca/search?sortOrder=price-asc&filter=", searchURL2: "", items: [] },
    "Walmart": { searchURL1: "https://www.walmart.ca/en/search?q=", searchURL2: "&sort=price_low&facet=fulfillment_method_in_store%3AIn-store", items: [] },
    "Costco": { searchURL1: "https://www.costco.ca/CatalogSearch?dept=All&keyword=", searchURL2: "&sortBy=item_location_pricing_salePrice%2Basc", items: [] },
    "Shoppers Drug Mart": { searchURL1: "https://shop.shoppersdrugmart.ca/search?text=", searchURL2: "", items: [] },
    "T&T": { searchURL1: "https://www.tntsupermarket.com/eng/search.html?query=", searchURL2: "&sort%5Bfilter%5D=Price%3A+Low+to+High%2Cprice-ASC", items: [] },
    "Dollarama": { searchURL1: "https://www.google.com/search?q=", searchURL2: " site%3Ainstacart.ca%2Fstore%2Fdollarama", items: [] },
    "Real Canadian Superstore": { searchURL1: "https://www.realcanadiansuperstore.ca/search?search-bar=", searchURL2: "&sort=price-asc", items: [] },
    "No Frills": { searchURL1: "https://www.nofrills.ca/search?search-bar=", searchURL2: "&sort=price-asc", items: [] },
    "Zehrs": { searchURL1: "https://www.zehrs.ca/search?search-bar=", searchURL2: "&sort=price-asc", items: [] },
    "Valu-mart": { searchURL1: "https://www.valumart.ca/search?search-bar=", searchURL2: "&sort=price-asc", items: [] },
    "Giant Tiger": { searchURL1: "https://www.gianttiger.com/search?q=", searchURL2: "&sort_by=price_asc", items: [] },
    "Wholesale Club": { searchURL1: "https://www.wholesaleclub.ca/search?search-bar=", searchURL2: "&sort=price-asc", items: [] },
    "Amazon.ca": { searchURL1: "https://www.amazon.ca/s?k=", searchURL2: "&s=price-asc-rank", items: [] },
    "Mark's": { searchURL1: "https://www.marks.com/en/search-results.html?q=", searchURL2: ";m_ct_sort=national-sort-price", items: [] },
    "Canadian Tire": { searchURL1: "https://www.canadiantire.ca/en/search-results.html?q=", searchURL2: ";m_ct_sort=national-sort-price", items: [] },
    "Home Hardware": { searchURL1: "https://www.homehardware.ca/en/search?query=", searchURL2: "&sortBy=price%2Basc", items: [] },
    "Stock Track": { searchURL1: "https://stocktrack.ca/?s=", searchURL2: "&search=", items: [] },
    "Google": { searchURL1: "https://www.google.com/search?q=", searchURL2: "", items: [] }
  }

  let groceryData = await loadLocalJsonData("grocery.json", null);
  validateGroceryData(groceryData);
  if (!groceryData) {
    if (pendingGrocery) throw new Error("Pending grocery changes have no readable local data");
    const now = new Date().toISOString();
    groceryData = { createdAt: now, lastUpdatedAt: now, stores: Websites };
    await saveLocalJsonData("grocery.json", groceryData);
    queueSyncChange({ grocery: true, repoId: repo.id }, "初始化购物搜索", "Initialized grocery search");
  }

  let currentItem = null;

  renderStoreAndItems();
  refreshGrocerySearchData = data => {
    groceryData = data;
    renderStoreAndItems();
  };

  document.getElementById("manage-btn-headerbar").onclick = () => {
    document.getElementById("manage-grocery-search-page").style.display = "block";
    showPage('manage-grocery-search', 'Manage Grocery Stores');
    renderManageGrocerySearchPage();
  };

  async function saveGroceryChange(zh, en) {
    try {
      groceryData.lastUpdatedAt = new Date(nextSyncTimestamp(Date.parse(groceryData.lastUpdatedAt))).toISOString();
      const pending = readPendingChanges().find(change => change.scope === "grocery");
      if (pending && pending.repoId !== String(repo.id)) {
        throw new Error("Grocery changes belong to another ledger");
      }
      await saveLocalJsonData("grocery.json", groceryData);
      queueSyncChange({ grocery: true, repoId: repo.id }, zh, en);
    } catch (error) {
      console.error("Failed to save grocery changes:", error);
      showStatusMessage(currentLang === "zh" ? "保存购物搜索失败，请检查本地存储。" : "Failed to save grocery search. Check local storage.", "error", 8000);
      throw error;
    }
  }

  function renderStoreAndItems() {
    try {
      const container = document.getElementById("storeItemList");

      // 🧭 Record scroll positions of all item-scroll containers
      const scrollMap = {};
      container.querySelectorAll('.store-row').forEach(row => {
        const storeName = row.querySelector('.store-button')?.textContent;
        const scrollDiv = row.querySelector('.item-scroll');
        if (storeName && scrollDiv) {
          scrollMap[storeName] = scrollDiv.scrollLeft;
        }
      });

      container.innerHTML = ''; // 🔄 Clear the container before re-rendering

      for (const [storeName, storeObj] of Object.entries(groceryData.stores)) {
        const storeRow = document.createElement("div");
        storeRow.className = "store-row";
        storeRow.dataset.storeName = storeName;

        const storeCol = document.createElement("div");
        storeCol.className = "store-col";

        const storeBtn = document.createElement("button");
        storeBtn.textContent = storeName;
        storeBtn.className = "store-button";

        storeBtn.onclick = async () => {
          const itemName = document.getElementById("itemBox").value.trim();
          const notes = document.getElementById("notesBox").value.trim();
          if (!itemName) return;

          const found = findItemInStores(groceryData, itemName);

          let itemObj;

          if (found) {
            // ✔ Item exists → update notes and move to end of SAME store
            const { storeName: existingStore, itemObj: existingItem } = found;
            // Remove from its current position
            groceryData.stores[existingStore].items =
              groceryData.stores[existingStore].items.filter(i => i !== existingItem);

            itemObj = existingItem;
            itemObj.itemNotes = notes; // Update notes

            // Push to end of the SAME store
            groceryData.stores[existingStore].items.push(itemObj);

          } else {
            // ✔ Item does NOT exist → create in clicked store
            itemObj = { item: itemName, itemNotes: notes };
            groceryData.stores[storeName].items.push(itemObj);
          }

          await saveGroceryChange(`更新购物物品：${itemObj.item}`, `Updated grocery item: ${itemObj.item}`);
          renderStoreAndItems();

          window.open(
            storeObj.searchURL1 + encodeURIComponent(itemObj.item) + storeObj.searchURL2,
            "_blank"
          );
        };

        storeCol.appendChild(storeBtn);

        // 📜 Create scrollable container for item buttons
        const itemScroll = document.createElement("div");
        itemScroll.className = "item-scroll";

        storeObj.items.forEach(itemObj => {
          const btn = document.createElement("button");
          btn.textContent = itemObj.item;
          btn.className = "item-button";
          btn.draggable = true;

          // 🚚 Enable drag functionality
          btn.addEventListener('dragstart', e => {
            e.dataTransfer.setData('text/plain', JSON.stringify(itemObj));
            e.dataTransfer.effectAllowed = 'move';
          });

          // 🖱️ Item button click: populate fields and open store link
          btn.onclick = async () => {
            const container = document.getElementById('storeItemList');
            const scrollY = container.scrollTop; // 🧭 Preserve scroll position

            // 1. Load into fields
            document.getElementById("itemBox").value = itemObj.item;
            document.getElementById("notesBox").value = itemObj.itemNotes;
            currentItem = { storeName, itemObj };

            // 2. Remove item from current store
            const arr = groceryData.stores[storeName].items;
            const idx = arr.indexOf(itemObj);
            if (idx !== -1) {
              arr.splice(idx, 1);
            }

            // 3. Push item to end
            arr.push(itemObj);

            // 4. Sync + re-render
            await saveGroceryChange(`调整购物物品顺序：${itemObj.item}`, `Reordered grocery item: ${itemObj.item}`);
            renderStoreAndItems();
            container.scrollTop = scrollY;

            // 5. Execute search
            window.open(
              storeObj.searchURL1 + encodeURIComponent(itemObj.item) + storeObj.searchURL2,
              "_blank"
            );
          };

          // 🗑️ Right-click to show delete option
          btn.addEventListener("contextmenu", e => {
            e.preventDefault();
            showGroceryItemDeleteButton(btn, storeName, itemObj);
          });

          // 📱 Long-press on touch devices to show delete
          let pressTimer;

          btn.addEventListener("touchstart", e => {
            pressTimer = setTimeout(() => showGroceryItemDeleteButton(btn, storeName, itemObj), 600);
          });

          btn.addEventListener("touchend", () => clearTimeout(pressTimer));

          itemScroll.appendChild(btn);
        });

        // 🧭 Restore scroll position if previously recorded
        if (scrollMap[storeName] !== undefined) {
          requestAnimationFrame(() => {
            itemScroll.scrollLeft = scrollMap[storeName];
          });
        }

        storeRow.appendChild(storeCol);
        storeRow.appendChild(itemScroll);
        container.appendChild(storeRow);

        // 🧲 Enable drag-and-drop to assign items to this store
        storeRow.addEventListener('dragover', e => e.preventDefault());
        storeRow.addEventListener('drop', async e => {
          e.preventDefault();
          const data = JSON.parse(e.dataTransfer.getData("text/plain"));
          const draggedName = data.item;   // FIXED

          // Find the real item object + its store
          const found = findItemInStores(groceryData, draggedName);
          if (!found) return;

          const { storeName: fromStore, itemObj } = found;
          const toStore = storeRow.dataset.storeName;
          if (toStore === fromStore) return;

          // Remove from old store
          groceryData.stores[fromStore].items =
            groceryData.stores[fromStore].items.filter(i =>
              !(i.item === itemObj.item && i.itemNotes === itemObj.itemNotes)
            );

          // Add to new store
          groceryData.stores[toStore].items.push(itemObj);

          await saveGroceryChange(`移动购物物品：${itemObj.item}`, `Moved grocery item: ${itemObj.item}`);
          renderStoreAndItems();
        });
      }
    } catch (err) {
      console.error('render store and item error:', err);
      showStatusMessage('Error rendering store and item', 'error');
    }
  }

  function findItemInStores(groceryData, itemName) {
    const normalized = itemName.trim().toLowerCase();

    for (const [storeName, storeObj] of Object.entries(groceryData.stores)) {
      const match = (storeObj.items || []).find(i =>
        i.item.trim().toLowerCase() === normalized
      );

      if (match) {
        return { storeName, itemObj: match };
      }
    }

    return null;
  }

  function showGroceryItemDeleteButton(targetBtn, storeName, itemObj) {
    const deleteBtn = document.createElement('button');
    deleteBtn.textContent = '🗑️';
    deleteBtn.className = 'item-delete-button';   // <-- add second class

    deleteBtn.onclick = async () => {
      groceryData.stores[storeName].items =
        groceryData.stores[storeName].items.filter(i => i !== itemObj);

      await saveGroceryChange(`删除购物物品：${itemObj.item}`, `Deleted grocery item: ${itemObj.item}`);
      renderStoreAndItems();
    };

    const existing = targetBtn.nextSibling;
    if (existing?.textContent === '🗑️') return;

    targetBtn.insertAdjacentElement('afterend', deleteBtn);

    setTimeout(() => deleteBtn.remove(), 2500);
  }

  document.getElementById('itemBox').oninput = () => {
    const query = document.getElementById('itemBox').value.trim();
    const resultsContainer = document.getElementById('searchResults');
    resultsContainer.innerHTML = '';
    renderLedgerPriceHistory(repo.id, query);

    if (!query) return;

    // Collect matches across all stores
    const matches = [];

    for (const [storeName, storeObj] of Object.entries(groceryData.stores)) {
      storeObj.items.forEach(itemObj => {
        if (itemObj.item.toLowerCase().includes(query.toLowerCase())) {
          matches.push({ storeName, itemObj });
        }
      });
    }

    if (matches.length === 0) {
      resultsContainer.textContent = 'No matches found.';
      document.getElementById('notesBox').value = "";
      return;
    }

    const exact = matches.find(m =>
      m.itemObj.item.toLowerCase() === query.toLowerCase()
    );

    if (exact) {
      document.getElementById('notesBox').value = exact.itemObj.itemNotes || "";
    } else {
      document.getElementById('notesBox').value = "";
    }

    // Sort alphabetically
    matches.sort((a, b) => a.itemObj.item.localeCompare(b.itemObj.item));

    // Render match buttons
    matches.forEach(({ storeName, itemObj }) => {
      const btn = document.createElement('button');
      btn.className = 'item-button';
      btn.textContent = `${itemObj.item}`;

      // Drag support
      btn.draggable = true;
      btn.addEventListener('dragstart', e => {
        document.getElementById('itemBox').blur();
        e.dataTransfer.setData('text/plain', JSON.stringify({ storeName, itemObj }));
        e.dataTransfer.effectAllowed = 'move';
      });

      // Click to load into input
      btn.onclick = async () => {
        resultsContainer.innerHTML = '';
        document.getElementById('itemBox').value = itemObj.item;
        document.getElementById('notesBox').value = itemObj.itemNotes;
        renderLedgerPriceHistory(repo.id, itemObj.item);

        currentItem = { storeName, itemObj };

        // Move item to end of its store list
        const items = groceryData.stores[storeName].items;
        groceryData.stores[storeName].items = items.filter(i => i !== itemObj).concat(itemObj);

        await saveGroceryChange(`调整购物物品顺序：${itemObj.item}`, `Reordered grocery item: ${itemObj.item}`);
        renderStoreAndItems();

        // Open search URL
        const store = groceryData.stores[storeName];
        window.open(store.searchURL1 + encodeURIComponent(itemObj.item) + store.searchURL2, '_blank');
      };

      resultsContainer.appendChild(btn);
    });
  };
  document.getElementById('itemBox').oninput();

  function renderManageGrocerySearchPage() {
    const container = document.getElementById("manage-store-list");
    container.innerHTML = "";

    const controls = document.getElementById("manage-controls");
    controls.innerHTML = `
      <button id="add-store-btn">Add Store</button>
      <button id="save-store-btn">Save</button>
      <button id="reset-preset-btn">Reset Preset</button>
      <button id="delete-store-btn">Delete Selected</button>
    `;

    const stores = groceryData.stores; // your unified JSON model

    for (const storeName in stores) {
      const store = stores[storeName];

      const row = document.createElement("div");
      row.className = "manage-store-row";

      row.innerHTML = `
        <input type="checkbox" class="store-checkbox" data-store="${storeName}">
        <input type="text" class="store-name-input" value="${storeName}">
        <input type="text" class="store-url1-input" value="${store.searchURL1}">
        <input type="text" class="store-url2-input" value="${store.searchURL2}">
        <div class="drag-handle" draggable="true">&#9776;</div>
      `;

      container.appendChild(row);
    }

    attachManageHandlers();
    attachFlexExpandHandlers();
    enableStoreReordering();
  }

  function attachFlexExpandHandlers() {
    const inputs = document.querySelectorAll(
      "#manage-store-list .store-name-input, \
     #manage-store-list .store-url1-input, \
     #manage-store-list .store-url2-input"
    );

    inputs.forEach(input => {
      input.addEventListener("focus", () => {
        // shrink all
        inputs.forEach(i => (i.style.flex = 1));

        // expand clicked
        input.style.flex = 4;
      });

      // Optional: restore equal flex on blur
      input.addEventListener("blur", () => {
        inputs.forEach(i => (i.style.flex = 2));
      });
    });
  }

  function addStoreRow() {
    const container = document.getElementById("manage-store-list");

    const row = document.createElement("div");
    row.className = "manage-store-row";

    row.innerHTML = `
      <input type="checkbox" class="store-checkbox">
      <input type="text" class="store-name-input" placeholder="Store name">
      <input type="text" class="store-url1-input" placeholder="Search URL 1">
      <input type="text" class="store-url2-input" placeholder="Search URL 2">
      <div class="drag-handle" draggable="true">&#9776;</div>
    `;

    container.appendChild(row);
  }

  async function saveStores() {
    const t = translations[currentLang];
    const rows = document.querySelectorAll(".manage-store-row");

    const newStores = {};

    for (const row of rows) {
      const nameInput = row.querySelector(".store-name-input");
      const url1Input = row.querySelector(".store-url1-input");
      const url2Input = row.querySelector(".store-url2-input");

      const name = nameInput.value.trim();
      const url1 = url1Input.value.trim();
      const url2 = url2Input.value.trim();

      const oldName = row.querySelector(".store-checkbox")?.dataset.store;

      // 1) Completely empty new row → ignore
      const isNewRow = !oldName; // or !groceryData.stores[oldName]
      const isCompletelyEmpty = !name && !url1 && !url2;

      if (isNewRow && isCompletelyEmpty) {
        // skip this row entirely
        continue;
      }

      // 2) For all other rows, name is required
      if (!name) {
        showStatusMessage(
          currentLang === "en" ? "Store name cannot be empty" : "商店名称不能为空",
          "error"
        );
        return;
      }

      // 3) Preserve items by old name if exists, otherwise by new name
      const sourceName = oldName || name;

      newStores[name] = {
        searchURL1: url1,
        searchURL2: url2,
        items: groceryData.stores[sourceName]?.items || []
      };
    }

    groceryData.stores = newStores;

    await saveGroceryChange("更新购物商店", "Updated grocery stores");
    renderStoreAndItems();

    goBack();
  }

  function deleteSelectedStores() {
    const rows = document.querySelectorAll(".manage-store-row");

    // Collect selected stores
    const selectedStores = [...rows]
      .map(row => {
        const checkbox = row.querySelector(".store-checkbox");
        return checkbox.checked ? checkbox.dataset.store : null;
      })
      .filter(Boolean);

    if (selectedStores.length === 0) return;

    // Check if any selected store has items
    for (const name of selectedStores) {
      if (groceryData.stores[name]?.items?.length > 0) {
        alert(
          currentLang === "en"
            ? `Cannot delete "${name}" because it still contains watchlist items`
            : `无法删除 "${name}"，因为它仍包含心愿物品`
        );
        return;
      }
    }

    // Build confirmation message
    let message = "";

    if (currentLang === "en") {
      message += `You selected ${selectedStores.length} store${selectedStores.length > 1 ? "s" : ""}.<br><br>`;
      message += `Selected stores:<br><b>${selectedStores.join(", ")}</b><br><br>`;
      message += `Confirm deletion?`;
    } else {
      message += `您选择了 ${selectedStores.length} 个商店。<br><br>`;
      message += `已选商店：<br><b>${selectedStores.join("，")}</b><br><br>`;
      message += `确认删除？`;
    }

    // Show confirmation popup
    showPopupWindow({
      title: currentLang === "en" ? "Confirm Deletion" : "确认删除",
      message,
      buttons: [
        {
          text: currentLang === "en" ? "Cancel" : "取消",
          primary: true,
          onClick: () => { }
        },
        {
          text: currentLang === "en" ? "Delete" : "删除",
          onClick: async () => {
            // Perform deletion
            for (const name of selectedStores) {
              delete groceryData.stores[name];
            }

            await saveGroceryChange(`删除购物商店：${selectedStores.join("、")}`, `Deleted grocery stores: ${selectedStores.join(", ")}`);
            renderStoreAndItems();
            renderManageGrocerySearchPage();
          }
        }
      ],
      onOutsideClick: (overlay) => { overlay.remove(); } // simply remove overlay
    });
  }

  async function resetPresetStores() {
    for (const name in Websites) {
      const preset = Websites[name];

      if (groceryData.stores[name]) {
        // Reset URLs
        groceryData.stores[name].searchURL1 = preset.searchURL1;
        groceryData.stores[name].searchURL2 = preset.searchURL2;
      } else {
        // Append new store
        groceryData.stores[name] = {
          searchURL1: preset.searchURL1,
          searchURL2: preset.searchURL2,
          items: []
        };
      }
    }

    await saveGroceryChange("重置预设购物商店", "Reset preset grocery stores");
    renderStoreAndItems();
    renderManageGrocerySearchPage();
  }

  function enableStoreReordering() {
    const list = document.getElementById("manage-store-list");
    let draggingRow = null;

    list.addEventListener("dragstart", e => {
      if (!e.target.classList.contains("drag-handle")) return;

      draggingRow = e.target.closest(".manage-store-row");
      draggingRow.classList.add("dragging");

      // Create ghost clone
      const ghost = draggingRow.cloneNode(true);
      ghost.style.width = `${draggingRow.offsetWidth}px`;
      ghost.style.opacity = "0.7";
      ghost.style.position = "absolute";
      ghost.style.top = "-9999px"; // off-screen

      document.body.appendChild(ghost);

      // ⭐ Keep horizontal position fixed
      const rect = draggingRow.getBoundingClientRect();
      const offsetX = e.clientX - rect.left; // cursor offset inside the row
      const offsetY = e.clientY - rect.top;

      // Anchor ghost so it stays aligned horizontally
      e.dataTransfer.setDragImage(ghost, offsetX, offsetY);

      setTimeout(() => ghost.remove(), 0);
    });

    list.addEventListener("dragend", () => {
      if (draggingRow) draggingRow.classList.remove("dragging");
      draggingRow = null;
    });

    list.addEventListener("dragover", e => {
      e.preventDefault();

      const after = getDragAfterElement(list, e.clientY);

      if (after == null) {
        list.appendChild(draggingRow);
      } else {
        list.insertBefore(draggingRow, after);
      }
    });
  }

  function getDragAfterElement(container, y) {
    const rows = [...container.querySelectorAll(".manage-store-row:not(.dragging)")];

    return rows.reduce((closest, child) => {
      const box = child.getBoundingClientRect();
      const offset = y - box.top - box.height / 2;

      if (offset < 0 && offset > closest.offset) {
        return { offset, element: child };
      } else {
        return closest;
      }
    }, { offset: Number.NEGATIVE_INFINITY }).element;
  }

  function attachManageHandlers() {
    document.getElementById("add-store-btn").onclick = addStoreRow;
    document.getElementById("save-store-btn").onclick = saveStores;
    document.getElementById("delete-store-btn").onclick = deleteSelectedStores;
    document.getElementById("reset-preset-btn").onclick = resetPresetStores;
  }
}

document.getElementById("open-receipt-scan")
  .addEventListener("click", () => {
    openReceiptScan({ returnOnly: false });
  });

let receiptScanMode = { returnOnly: false };
window._currentReceiptFile = null;

function openReceiptScan(options = { returnOnly: false }) {
  receiptScanMode = options;
  console.log('receiptScanMode', receiptScanMode)
  showPage("scan-receipt", "Scan Receipt");
  let target = document.getElementById("scan-receipt-page");
}

document.getElementById("receipt-take-photo")
  .addEventListener("click", () => openReceiptFileInput(true));

document.getElementById("receipt-upload-photo")
  .addEventListener("click", () => openReceiptFileInput(false));

function openReceiptFileInput(useCamera) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";

  if (useCamera) {
    input.capture = "environment";
  }

  input.onchange = () => {
    const file = input.files[0];
    if (!file) return;

    window._currentReceiptFile = file;

    document.getElementById("receipt-image").src = URL.createObjectURL(file);
    document.getElementById("receipt-processed-image").src = "";

    document.getElementById("receipt-previews").style.display = "block";

    document.getElementById("run-ocr-btn").disabled = true;
    document.getElementById("receipt-confirm-btn").style.display = "none";

    schedulePreprocessUpdate();
  };

  input.click();
}

async function preprocessImage(file, settings) {
  return new Promise((resolve) => {
    const img = new Image();
    img.src = URL.createObjectURL(file);

    img.onload = () => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");

      canvas.width = img.width;
      canvas.height = img.height;

      // Draw original
      ctx.drawImage(img, 0, 0);

      // ALWAYS keep a clean copy of the original pixels
      const original = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const imageData = ctx.createImageData(canvas.width, canvas.height);

      const src = original.data;
      const dst = imageData.data;

      // Normalize slider values
      const brightness = 1 + (settings.brightness / 100);   // 1 = neutral
      const contrast = 1 + (settings.contrast / 100);   // 1 = neutral
      const highlights = 1 + (settings.highlights / 100);   // 1 = neutral
      const shadows = 1 + (settings.shadows / 100);   // 1 = neutral

      // Precompute contrast factor
      const c = contrast;
      const intercept = 128 * (1 - c);

      // Loop pixels
      for (let i = 0; i < src.length; i += 4) {
        // Grayscale from ORIGINAL pixels
        let gray = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];

        // Brightness
        gray *= brightness;

        // Contrast
        gray = gray * c + intercept;

        // Shadows (lift or deepen)
        if (shadows !== 1 && gray < 128) {
          gray = gray + (128 - gray) * (1 - shadows);
        }

        // Highlights (recover or boost)
        if (highlights !== 1 && gray > 128) {
          gray = gray + (gray - 128) * (highlights - 1);
        }

        gray = Math.max(0, Math.min(255, gray));

        dst[i] = dst[i + 1] = dst[i + 2] = gray;
        dst[i + 3] = 255;
      }

      ctx.putImageData(imageData, 0, 0);

      // OPTIONAL: threshold only if user wants it
      if (settings.threshold === true) {
        const threshold = otsuThreshold(dst);
        for (let i = 0; i < dst.length; i += 4) {
          const v = dst[i] < threshold ? 0 : 255;
          dst[i] = dst[i + 1] = dst[i + 2] = v;
        }
        ctx.putImageData(imageData, 0, 0);
      }

      canvas.toBlob((blob) => resolve(blob), "image/png");
    };
  });
}

function otsuThreshold(data) {
  const hist = new Array(256).fill(0);

  // Build histogram
  for (let i = 0; i < data.length; i += 4) {
    hist[data[i]]++;
  }

  const total = data.length / 4;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];

  let sumB = 0;
  let wB = 0;
  let wF = 0;

  let maxVar = 0;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;

    wF = total - wB;
    if (wF === 0) break;

    sumB += t * hist[t];

    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;

    const between = wB * wF * (mB - mF) * (mB - mF);

    if (between > maxVar) {
      maxVar = between;
      threshold = t;
    }
  }

  return threshold;
}

["brightness", "contrast", "highlights", "shadows"].forEach(id => {
  document.getElementById(id).addEventListener("input", () => {
    document.getElementById("run-ocr-btn").disabled = true;
    document.getElementById("receipt-confirm-btn").style.display = "none";
    document.getElementById("receipt-processed-image").src = "";
    schedulePreprocessUpdate();
  });
});

let preprocessTimer = null;

function schedulePreprocessUpdate() {
  clearTimeout(preprocessTimer);
  preprocessTimer = setTimeout(updateProcessedPreview, 400); // 400ms delay
}

async function updateProcessedPreview() {
  const file = window._currentReceiptFile;
  if (!file) return;

  const settings = {
    brightness: +document.getElementById("brightness").value,
    contrast: +document.getElementById("contrast").value,
    highlights: +document.getElementById("highlights").value,
    shadows: +document.getElementById("shadows").value
  };

  const processedBlob = await preprocessImage(file, settings);
  const processedUrl = URL.createObjectURL(processedBlob);

  if (window._processedUrl) {
    URL.revokeObjectURL(window._processedUrl);
  }

  document.getElementById("receipt-processed-image").src = processedUrl;
  document.getElementById("run-ocr-btn").disabled = false;

  // Save for OCR
  window._processedBlob = processedBlob;
}

document.getElementById("run-ocr-btn").onclick = async () => {
  const blob = window._processedBlob;
  if (!blob) return;

  await runReceiptOCR(blob);
};

async function runReceiptOCR(processedBlob) {
  document.getElementById("receipt-confirm-btn").style.display = "none";

  const resultsBox = document.getElementById("receipt-ocr-results");
  resultsBox.innerHTML = "Recognizing…";

  const { data: { text: rawText } } = await Tesseract.recognize(processedBlob, "eng", {
    tessedit_char_whitelist: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz.$:/-%() ",
    preserve_interword_spaces: "1",
    user_defined_dpi: "300",
    tessedit_pageseg_mode: "6",
    tessedit_char_blacklist: "|{}[]<>",
  });

  // STEP 1 — Correct the OCR text
  const correctedText = correctOCRText(rawText);

  // STEP 2 — Parse the corrected text
  const parsed = parseCorrectedText(correctedText);

  // STEP 3 — Display everything
  resultsBox.innerHTML = `
    <div><strong>Merchant:</strong> ${parsed.merchant || "-"}</div>
    <div><strong>Date:</strong> ${parsed.date || "-"}</div>

    <div style="margin-top:1rem;"><strong>Parsed Items:</strong></div>
    <pre style="white-space:pre-wrap;">${JSON.stringify(parsed.items, null, 2)}</pre>

    <div style="margin-top:1rem;"><strong>Discounts:</strong></div>
    <pre style="white-space:pre-wrap;">${JSON.stringify(parsed.discounts, null, 2)}</pre>

    <div style="margin-top:1rem;"><strong>Taxes:</strong></div>
    <pre style="white-space:pre-wrap;">${JSON.stringify(parsed.taxes, null, 2)}</pre>

    <div style="margin-top:1rem;"><strong>Fees:</strong></div>
    <pre style="white-space:pre-wrap;">${JSON.stringify(parsed.fees, null, 2)}</pre>

    <div><strong>Total:</strong> ${parsed.total || "-"}</div>

    <div style="margin-top:1rem;"><strong>Corrected Text:</strong></div>
    <pre style="white-space:pre-wrap; font-size:0.9em;">
  ${correctedText}
    </pre>

    <div style="margin-top:1rem;"><strong>Raw OCR Text:</strong></div>
    <pre style="white-space:pre-wrap; font-size:0.9em;">
  ${rawText}
    </pre>
  `;

  window._receiptParsed = parsed;

  document.getElementById("receipt-confirm-btn").style.display = "block";
}

function correctOCRText(raw) {
  return raw
    // Fix kg variants: ke, ks, k9, 1b, Ib, |b → kg
    .replace(/\b(k[e9s]|1b|Ib|\|b)\b/gi, "kg")

    // Fix decimals: "1. 38" → "1.38"
    .replace(/(\d)\.\s+(\d)/g, "$1.$2")

    // Fix decimals: "1 .38" → "1.38"
    .replace(/(\d)\s*\.\s*(\d{2})/g, "$1.$2")

    // Fix "$1. 52" → "$1.52"
    .replace(/\$\s*(\d)\.\s*(\d{2})/g, "\$$1.$2")

    // Fix "/ kg" → "/kg"
    .replace(/\s*\/\s*(kg|lb)/gi, "/$1")

    // Fix "@  $1.52" → "@ $1.52"
    .replace(/\@\s*\$/g, "@ $")

    // Remove garbage characters
    .replace(/[^\w\s\.\@\$\-\/]/g, " ")

    // Collapse spaces
    .replace(/[ \t]+/g, " ")

    .trim();
}

function parseCorrectedText(text) {
  console.log('Corrected OCR text to parse: ', text)
  const lines = text.split("\n").map(l => l.trim()).filter(Boolean);

  let date = null;
  const items = [];
  const discounts = [];
  const taxes = [];
  const fees = [];
  let total = null;
  let merchant = null;
  let pendingName = null;

  for (const line of lines) {
    let trimmedLine = line.trim();
    let m;

    // Skip obvious non-item / summary lines
    if (/MASTERCARD|VISA|DEBIT|CREDIT|ACCOUNT|COPY/i.test(trimmedLine)) continue;

    // Date detection
    m = trimmedLine.match(/\b(\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{2,4})\b/);
    if (m) {
      date = m[1];
      continue;
    }

    // 1) Weight item: allow "kg Net", "kg Gross", "kg Tare", etc.
    m = trimmedLine.match(/^(.*?)(?:\s+)?([\d.]+)\s*(kg|lb).*@\s*\$?([\d.]+)\/(kg|lb).*?\$?([\d.]+)(?:\s*[A-Za-z ]+)?$/i);
    if (m) {
      let namePart = m[1].trim();
      // If name is pure number, try using pendingName instead

      if (/^\d+$/.test(namePart) && pendingName) {
        namePart = pendingName.trim();
      }

      items.push({
        name: namePart || pendingName || "",
        quantity: `${m[2]} ${m[3]}`,
        unit_price: `$${parseFloat(m[4]).toFixed(2)}/${m[5]}`,
        item_total: parseFloat(m[6])
      });

      pendingName = null;
      continue;
    }

    // 2.1) Count item: Divisor format: "2 @2/$1.87 W 1.87"
    m = trimmedLine.match(/^(.*?)(\d+)\s*@\s*.*?(\d+(?:\.\d+)?\/\$?\d+\.\d{2}).*?\$?(\d+\.\d{2})?(?:\s*[A-Za-z ]+)?$/i);
    if (m) {
      let namePart = m[1].trim();

      if (/^\d+(\.\d+)?$/.test(namePart)) {
        namePart = pendingName || "";
      }

      let unitExpr = m[3];   // "2/$1.87"
      let unit_price_each = null;
      let priceForDivisor = null;

      if (unitExpr.includes("/")) {
        const cleaned = unitExpr.replace("$", "");  // "2/1.87"
        const [divisorStr, priceStr] = cleaned.split("/");

        const divisor = parseFloat(divisorStr);
        priceForDivisor = parseFloat(priceStr);

        if (!isNaN(divisor) && !isNaN(priceForDivisor) && divisor > 0) {
          unit_price_each = priceForDivisor / divisor;
        }
      }

      items.push({
        name: namePart,
        quantity: parseInt(m[2], 10),
        unit_price: unit_price_each,  // 0.935
        unit_price_string: unitExpr, // "2/$1.87"
        item_total: parseFloat(m[4]) || priceForDivisor  // final price
      });

      pendingName = null;
      continue;
    }


    // 2.2) Count item: "6 @ 0.45 2.70"
    m = trimmedLine.match(/^(.*?)(\d+)\s*@\s*\$?(\d+(?:\.\d+)?).*?\$?(\d+\.\d{2})(?:\s*[A-Za-z ]+)?$/i);
    if (m) {
      let namePart = m[1].trim();

      if (/^\d+(\.\d+)?$/.test(namePart)) {
        namePart = pendingName || "";
      }

      items.push({
        name: namePart || pendingName || "",
        quantity: parseInt(m[2], 10),
        unit_price: m[3],
        item_total: parseFloat(m[4])
      });

      pendingName = null;
      continue;
    }

    // 3) Discount / loyalty
    if (/(LOYALTY|SAVINGS|DISCOUNT|COUPON|P[O0]INTS|PT[S5]|redem(p|ption)?|redeem)/i.test(trimmedLine)) {
      discounts.push(trimmedLine);
      continue;
    }

    // 4) Tax
    if (/(HST|GST|PST|TAX)/i.test(trimmedLine)) {
      taxes.push(trimmedLine);
      continue;
    }

    // 5) Fees
    if (/(fee)/i.test(trimmedLine)) {
      fees.push(trimmedLine);
      continue;
    }

    // 6) Total (but don't treat as item)
    m = trimmedLine.match(/(TOTAL|AMOUNT DUE|GRAND TOTAL).*?\$?([\d.]+)(?:\s*[A-Za-z ]+)?$/i);
    if (m) {
      total = parseFloat(m[2]);
      continue;
    }

    // 7) other items that end with a number
    m = trimmedLine.match(/^(?:\d+\s+)?(.+?)\s*\$?(\d+\.\d{2}).*$/i);
    if (m) {
      let name = m[1].trim();

      // If name is pure number, try using pendingName instead
      if (/^\d+$/.test(name) && pendingName) {
        name = pendingName.trim();
        pendingName = null;
      }

      // Skip if name is exactly "master"
      if (name.toLowerCase() === "master") continue;

      items.push({
        name,
        item_total: parseFloat(m[2])
      });

      continue;
    }

    // if a line doesn't meet above rules but meets below rules, take it as a pending name
    if (
      /^[A-Za-z].{2,}/.test(trimmedLine) &&   // starts with a letter
      !/\d/.test(trimmedLine) &&              // contains NO digits
      !/^=/.test(trimmedLine) &&              // does NOT begin with "="
      !/=$/.test(trimmedLine)                 // does NOT end with "="
    ) {
      if (!merchant) {
        merchant = trimmedLine.trim();
      } else {
        pendingName = trimmedLine.trim();
      }
      continue;
    }
  }

  return { merchant, date, items, discounts, taxes, fees, total };
}

function cleanName(str) {
  return str
    .replace(/[^A-Za-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

document.getElementById("receipt-confirm-btn")
  .addEventListener("click", () => {
    const t = translations[currentLang];

    const data = window._receiptParsed;

    if (!receiptScanMode.returnOnly) {
      // Standalone mode → go to create page
      let entryId = applyReceiptToWorkspace("create", null, data);
      goBack();

      showPage("transaction", t.create, { 'mode': 'scanReceipt', 'transactionId': entryId });
      // disable bookmark button when creating an entry in scanReceipt mode
      document.getElementById("bookmark-btn-headerbar").style.display = "none";

    } else {
      // Inline mode → return to existing transaction
      closeReceiptScan();
      applyReceiptToWorkspace("transaction", latestOptions.transactionId, data);
      goBack();

      const ws = workspace.transactions[latestOptions.transactionId];
      switchTab(ws.inputTypeIndex, 'auto');
    }
  });

function closeReceiptScan() {
  goBack();
}

function applyReceiptToWorkspace(mode, transactionId, data) {
  let ws;
  let entryId;
  let entryData;

  if (mode === "create") {

    // instead, make an entry
    const now = new Date();

    entryId =
      String(now.getFullYear()) +
      String(now.getMonth() + 1).padStart(2, "0") +
      String(now.getDate()).padStart(2, "0") +
      String(now.getHours()).padStart(2, "0") +
      String(now.getMinutes()).padStart(2, "0") +
      String(now.getSeconds()).padStart(2, "0") +
      Math.floor(Math.random() * 1_000_000)
        .toString()
        .padStart(6, "0");

    if (!workspace.transactions[entryId]) { // initialize
      workspace.transactions[entryId] = {};

      workspace.transactions[entryId].entryId = entryId;
      workspace.transactions[entryId].inputTypeIndex = 0;
      workspace.transactions[entryId].inputType = transactionTypes[0]; // start with expense
      workspace.transactions[entryId].amount = 0;
      workspace.transactions[entryId].calculation = "";
      workspace.transactions[entryId].tags = [];
      workspace.transactions[entryId].notes = "";
      const activeForm = workspace.transactions[entryId].inputType + "-form";
      let dateTimeBtn = document.querySelector(`#${activeForm} .selector-button[data-type='datetime']`);
      let householdBtn = document.querySelector(`#${activeForm} .selector-button[data-type='household']`);
      let categoryBtn = document.querySelector(`#${activeForm} .selector-button[data-type='category']`);
      let accountBtn = document.querySelector(`#${activeForm} .selector-button[data-type='account']`);
      let subjectBtn = document.querySelector(`#${activeForm} .selector-button[data-type='subject']`);
      let collectionBtn = document.querySelector(`#${activeForm} .selector-button[data-type='collection']`);

      setCurrentTime(dateTimeBtn, workspace.transactions[entryId]);
      setDefaultLedger(householdBtn, workspace.transactions[entryId]);
      setDefaultCategory(categoryBtn, workspace.transactions[entryId]);
      setDefaultAccount(accountBtn, workspace.transactions[entryId]);
      setDefaultSubject(subjectBtn, workspace.transactions[entryId]);
      setDefaultCollection(collectionBtn, workspace.transactions[entryId]);
    }
    ws = workspace.transactions[entryId];
  } else {
    ws = workspace.transactions[transactionId];
  }

  // -----------------------------
  // Insert OCR fields into workspace
  // -----------------------------

  // Date → inputTransactionTime
  if (data.date) {
    ws.inputTransactionTime = normalizeDate(data.date);

    const [yyyy, mm, dd, hh, min, ss] = parseDateFromString(ws.inputTransactionTime);

    if (!ws.inputTransactionTimeRaw) { ws.inputTransactionTimeRaw = {}; }

    ws.inputTransactionTimeRaw.yyyy = Number(yyyy);
    ws.inputTransactionTimeRaw.mm = Number(mm);
    ws.inputTransactionTimeRaw.dd = Number(dd);
    ws.inputTransactionTimeRaw.hh = Number(hh);
    ws.inputTransactionTimeRaw.min = Number(min);
    ws.inputTransactionTimeRaw.ss = Number(ss);
  }

  // Total → amount
  if (data.total) {
    ws.amount = parseFloat(data.total);
  }

  // Items → append to notes or custom field
  if (data.items && data.items.length > 0) {
    ws.items = data.items.map(i => ({
      name: i.name || "",
      unitPrice: i.unit_price || i.item_total || "",
      price: i.item_total || ""
    }));
  }

  if (data.merchant) {
    ws.notes = (ws.notes || "") + "\n" + data.merchant;
  }

  return entryId
}

function normalizeDate(raw) {
  // Convert 2024/05/31 or 05-31-2024 → YYYY-MM-DD HH:mm
  const d = new Date(raw);
  return d.toISOString().slice(0, 16).replace("T", " ");
}

function OpenInterestRateCal() {
  showPage("interest-rate-cal", "利率计算");
  buildInterestRateCalHome();

  // ---------- UI BUILDERS ----------

  function getCalScroll() {
    return document.getElementById("interest-rate-cal-scroll");
  }

  function buildInterestRateCalHome() {
    const scroll = getCalScroll();
    scroll.innerHTML = `
      <div id="mode-selector"></div>
      <div id="mode-content"></div>
    `;

    const selector = document.getElementById("mode-selector");
    selector.innerHTML = "";

    const grid = document.createElement("div");
    grid.className = "ir-mode-grid";
    selector.appendChild(grid);

    grid.appendChild(createModeButton("1）基于账本数据", loadMode1));
    grid.appendChild(createModeButton("2）基于每日余额", loadMode2));
    grid.appendChild(createModeButton("3）基于每日变动", loadMode3));
    grid.appendChild(createModeButton("4）重新加载已保存的计算", loadSavedCalculations));
  }

  function createModeButton(text, onClick) {
    const btn = document.createElement("button");
    btn.className = "big-button";
    btn.type = "button";
    btn.textContent = text;
    btn.addEventListener("click", onClick);
    return btn;
  }

  function makeInstructions(text) {
    const div = document.createElement("div");
    div.className = "ir-instructions";
    div.innerHTML = text;
    return div;
  }

  function makeLabel(text) {
    const div = document.createElement("div");
    div.className = "label";
    div.textContent = text;
    return div;
  }

  function makeInput(type, placeholder = "") {
    const input = document.createElement("input");
    input.type = type;
    input.placeholder = placeholder;
    input.className = "text-input";

    return input;
  }

  const savedCalculationsProperty = "interestRateCalculations";

  async function getSavedCalculations() {
    const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", {});
    return personalSettings[savedCalculationsProperty] ?? [];
  }

  async function saveCalculation(calculation, name) {
    const savedCalculations = await getSavedCalculations();
    if (!savedCalculations) return false;

    try {
      savedCalculations.unshift({
        ...calculation,
        ...(name ? { name } : {}),
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        savedAt: new Date().toISOString()
      });
      return await persistCalculationChanges(savedCalculations, "本次计算已保存", false);
    } catch (error) {
      console.error("Failed to save interest calculation:", error);
      showStatusMessage("保存本次计算失败", "error");
      return false;
    }
  }

  function createNameEditor({ initialName = "", onConfirm }) {
    const editor = document.createElement("div");
    editor.className = "ir-name-editor";
    editor.hidden = true;

    const input = makeInput("text", "名称（可留空，使用默认名称）");
    input.classList.add("ir-name-input");
    input.value = initialName;

    const confirmButton = document.createElement("button");
    confirmButton.type = "button";
    confirmButton.className = "big-button primary-btn";
    confirmButton.textContent = "确认";
    confirmButton.addEventListener("click", async () => {
      confirmButton.disabled = true;
      try {
        if (await onConfirm(input.value.trim()) !== false) editor.hidden = true;
      } catch (error) {
        console.error("Failed to confirm saved calculation name:", error);
        showStatusMessage("保存名称失败", "error");
      } finally {
        confirmButton.disabled = false;
      }
    });

    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.className = "big-button";
    cancelButton.textContent = "取消";
    cancelButton.addEventListener("click", () => {
      editor.hidden = true;
    });

    const buttons = document.createElement("div");
    buttons.className = "ir-name-editor-buttons";
    buttons.append(confirmButton, cancelButton);
    editor.append(input, buttons);

    input.addEventListener("keydown", event => {
      if (event.key === "Enter") confirmButton.click();
      if (event.key === "Escape") editor.hidden = true;
    });

    editor.open = () => {
      editor.hidden = false;
      input.focus();
    };
    return editor;
  }

  async function loadSavedCalculations() {
    const content = document.getElementById("mode-content");
    content.innerHTML = "";

    const card = document.createElement("div");
    card.className = "ir-card";
    content.appendChild(card);

    const title = document.createElement("div");
    title.className = "section-title";
    title.textContent = "4) 重新加载已保存的计算";
    card.appendChild(title);

    const savedCalculations = await getSavedCalculations();
    if (savedCalculations.length === 0) {
      card.appendChild(makeInstructions("目前没有已保存的计算。"));
      return;
    }

    const list = document.createElement("div");
    list.className = "ir-saved-calculations";
    savedCalculations.forEach(calculation => {
      const item = document.createElement("div");
      item.className = "ir-saved-item";

      const loadButton = document.createElement("button");
      loadButton.type = "button";
      loadButton.className = "big-button ir-saved-load";
      loadButton.textContent = getCalculationLabel(calculation);

      const actions = document.createElement("div");
      actions.className = "ir-saved-actions";

      const renameButton = document.createElement("button");
      renameButton.type = "button";
      renameButton.className = "edit-btn";
      renameButton.textContent = "重命名";
      renameButton.addEventListener("click", () => renameCalculation(calculation, item, list));

      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "delete-btn";
      deleteButton.textContent = "删除";
      deleteButton.addEventListener("click", () => deleteCalculation(calculation));

      actions.append(renameButton, deleteButton);
      item.append(loadButton, actions);
      list.appendChild(item);

      let swipeItem = null;
      attachMobileGesture(item, {
        enableClick: true,
        dragMode: "immediate",
        dragDirection: "horizontal",
        enableLongPressDelete: true,
        longPressTime: 500,
        onClick: e => {
          if (e.target.closest(".ir-saved-actions")) return;
          restoreCalculation(calculation);
        },
        onLongPressDelete: () => {
          if (item.classList.contains("show-actions")) {
              item.classList.remove("show-actions");
          } else {
              item.classList.add("show-actions");
          }
        },
        onDragStart: e => {
          swipeItem = e.target.closest(".ir-saved-item");
          if (swipeItem) swipeItem._swipeStartX = e.touches[0].clientX;
        },
        onDragEnd: e => {
          if (!swipeItem) return;
          const distance = swipeItem._swipeStartX - e.changedTouches[0].clientX;
          if (distance > 40) swipeItem.classList.add("show-actions");
          else if (distance < -40) swipeItem.classList.remove("show-actions");
          swipeItem = null;
        },
        onRightClick: () => {
          if (item.classList.contains("show-actions")) {
              item.classList.remove("show-actions");
          } else {
              item.classList.add("show-actions");
          }
        }
      });
    });
    card.appendChild(list);
  }

  function getCalculationLabel(calculation) {
    if (calculation.name) return calculation.name;
    const savedAt = new Date(calculation.savedAt);
    const dateLabel = Number.isNaN(savedAt.getTime())
      ? ""
      : savedAt.toLocaleString();
    const modeLabel = calculation.mode === "mode2" ? "基于每日余额" : "基于每日变动";
    return `${modeLabel}${dateLabel ? ` · ${dateLabel}` : ""}`;
  }

  async function persistCalculationChanges(savedCalculations, successMessage = "已保存更改", refreshList = true) {
    try {
      const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", {});
      if (!personalSettings || typeof personalSettings !== "object" || Array.isArray(personalSettings)) {
        throw new TypeError("Personal settings must be an object");
      }
      personalSettings[savedCalculationsProperty] = savedCalculations;
      personalSettings.updatedAt = nextSyncTimestamp(personalSettings.updatedAt ?? 0);
      await saveLocalJsonData("ledger-personal-settings.json", personalSettings);
      if (refreshList) await loadSavedCalculations();
      queueSyncChange({ syncPersonalSettings: true }, "更新保存的利息计算", "Updated saved interest calculations");
      showStatusMessage(successMessage, "success");
      return true;
    } catch (error) {
      console.error("Failed to update saved interest calculations:", error);
      showStatusMessage("更新已保存的计算失败", "error");
      return false;
    }
  }

  function renameCalculation(calculation, item, list) {
    list.querySelector(".ir-name-editor")?.remove();
    item.classList.remove("show-actions");

    const editor = createNameEditor({
      initialName: calculation.name || "",
      onConfirm: async name => {
        const savedCalculations = await getSavedCalculations();
        if (!savedCalculations) return false;
        const saved = savedCalculations.find(entry => entry.id === calculation.id);
        if (!saved) {
          showStatusMessage("找不到要重命名的计算", "error");
          return false;
        }
        if (name) saved.name = name;
        else delete saved.name;
        return await persistCalculationChanges(savedCalculations);
      }
    });
    item.after(editor);
    editor.open();
  }

  function deleteCalculation(calculation) {
    showPopupWindow({
      title: "确认删除",
      message: "确定删除此计算吗？此操作无法撤销。",
      buttons: [
        {
          text: "删除",
          onClick: async () => {
            const savedCalculations = await getSavedCalculations();
            if (!savedCalculations) return;
            const remaining = savedCalculations.filter(item => item.id !== calculation.id);
            if (remaining.length === savedCalculations.length) {
              showStatusMessage("找不到要删除的计算", "error");
              return;
            }
            await persistCalculationChanges(remaining);
          }
        },
        {
          text: "取消",
          primary: true
        }
      ],
      onOutsideClick: overlay => overlay.remove()
    });
  }

  function restoreCalculation(calculation) {
    if (!calculation.fields || !calculation.result) {
      showStatusMessage("已保存的计算数据不完整", "error");
      return;
    }

    if (calculation.mode === "mode2") {
      loadMode2();
      const rowsContainer = document.getElementById("mode2-balance-rows");
      rowsContainer.innerHTML = "";
      (calculation.fields.balanceRows || []).forEach(row => {
        const line = makeBalanceLine();
        line.querySelector(".row-date").value = row.date || "";
        line.querySelector(".row-balance").value = row.balance ?? "";
        rowsContainer.appendChild(line);
      });
      if (rowsContainer.children.length === 0) rowsContainer.appendChild(makeBalanceLine());
      document.querySelector("#mode-content .ir-card input[type='number']:not(.row-balance)").value =
        calculation.fields.interest ?? "";
    } else if (calculation.mode === "mode3") {
      if (calculation.fields.method !== "start" && calculation.fields.method !== "end") {
        showStatusMessage("已保存的计算方式无效", "error");
        return;
      }
      loadMode3();
      document.querySelector(`input[name="m3method"][value="${calculation.fields.method}"]`).checked = true;
      document.querySelector('input[name="m3method"]:checked').dispatchEvent(new Event("change"));
      document.getElementById("m3-balance").value = calculation.fields.balance ?? "";

      const rowsContainer = document.getElementById("mode3-change-rows");
      rowsContainer.innerHTML = "";
      (calculation.fields.changeRows || []).forEach(row => {
        const line = makeChangeLine();
        line.querySelector(".row-date").value = row.date || "";
        line.querySelector(".row-change").value = row.change ?? "";
        rowsContainer.appendChild(line);
      });
      if (rowsContainer.children.length === 0) rowsContainer.appendChild(makeChangeLine());
      const numberInputs = document.querySelectorAll("#mode-content .ir-card input[type='number']");
      numberInputs[numberInputs.length - 1].value = calculation.fields.interest ?? "";
    } else {
      showStatusMessage("无法识别已保存的计算类型", "error");
      return;
    }

    showInterestResult(calculation.result);
  }

  function enableAutoAdvance(input, containerSelector, makeNewRow) {
    input.addEventListener("keydown", e => {
      if (e.key !== "Enter") return;

      const container = document.querySelector(containerSelector);
      const inputs = Array.from(container.querySelectorAll("input"));
      const index = inputs.indexOf(input);

      // Case 0: If this is a date input and it's empty → fill today immediately
      if (input.classList.contains("row-date") && !input.value) {
        input.value = new Date().toISOString().slice(0, 10);
      }

      // Case 1: Not last input → move to next input inside this container only
      if (index < inputs.length - 1) {
        inputs[index + 1].focus();
        return;
      }

      // Case 2: Last input → create new row
      e.preventDefault();

      const newRow = makeNewRow();
      container.appendChild(newRow);

      // Auto-fill date of new row
      const dateInput = newRow.querySelector(".row-date");
      const rows = Array.from(container.children);
      const rowIndex = rows.indexOf(newRow);

      if (rowIndex > 0) {
        const prevDate = rows[rowIndex - 1].querySelector(".row-date").value;
        dateInput.value = prevDate || new Date().toISOString().slice(0, 10);
      } else {
        dateInput.value = new Date().toISOString().slice(0, 10);
      }

      // Focus the date input of the new row
      dateInput.focus();
    });
  }

  // ---------- MODE 1 (PLACEHOLDER) ----------

  function loadMode1() {
    const content = document.getElementById("mode-content");
    content.innerHTML = "";

    const card = document.createElement("div");
    card.className = "ir-card";
    content.appendChild(card);

    const title = document.createElement("div");
    title.className = "section-title";
    title.textContent = "1) 基于账本数据";
    card.appendChild(title);

    card.appendChild(makeInstructions(`
      此模式将根据账本自动计算指定月份的日均余额和利率。<br>
      功能尚未完成。
    `));

    const msg = document.createElement("div");
    msg.style.color = "var(--card)";
    msg.textContent = "此模式尚未实现。";
    card.appendChild(msg);
  }

  // ---------- MODE 2 (DAILY BALANCE) ----------

  function loadMode2() {
    const content = document.getElementById("mode-content");
    content.innerHTML = "";

    const card = document.createElement("div");
    card.className = "ir-card";
    card.classList.add("ir-mode2-card");
    content.appendChild(card);

    const title = document.createElement("div");
    title.className = "section-title";
    title.textContent = "2) 基于每日余额";
    card.appendChild(title);

    card.appendChild(makeInstructions(`
      请输入从开始日到结束日之间的每日余额。<br>
      只需填写“余额发生变化的日期”。<br>
      第一行的日期视为开始日期，最后一行视为结束日期。<br>
      空白行将自动跳过。
    `));

    const rowsContainer = document.createElement("div");
    rowsContainer.id = "mode2-balance-rows";
    rowsContainer.className = "ir-section";
    card.appendChild(rowsContainer);

    rowsContainer.appendChild(makeBalanceLine());

    const addBtn = document.createElement("button");
    addBtn.className = "big-button ir-add-btn";
    addBtn.textContent = "＋ 添加一行";
    addBtn.onclick = () => rowsContainer.appendChild(makeBalanceLine());
    card.appendChild(addBtn);

    const interestLabel = makeLabel("收到的利息");
    card.appendChild(interestLabel);

    const interestInput = makeInput("number", "例如：35.27");
    interestInput.step = "0.01";
    card.appendChild(interestInput);

    const calcBtn = document.createElement("button");
    calcBtn.className = "big-button primary-btn";
    calcBtn.textContent = "计算利率";
    function calculate() {
      const rows = collectBalanceRows(rowsContainer);
      if (!rows) return null;
      return calculateFromDailyBalances(rows, interestInput.value);
    }
    calcBtn.onclick = () => {
      const result = calculate();
      if (result) showInterestResult(result);
    };
    const saveBtn = document.createElement("button");
    saveBtn.className = "big-button primary-btn";
    saveBtn.textContent = "保存本次计算";
    let pendingCalculation = null;
    saveBtn.onclick = () => {
      const rows = collectBalanceRows(rowsContainer);
      if (!rows) return;
      const result = calculateFromDailyBalances(rows, interestInput.value);
      if (!result) return;
      pendingCalculation = {
        mode: "mode2",
        fields: { balanceRows: rows, interest: interestInput.value },
        result
      };
      nameEditor.open();
    };
    const actions = document.createElement("div");
    actions.className = "ir-calculation-actions";
    actions.append(calcBtn, saveBtn);
    card.appendChild(actions);
    const nameEditor = createNameEditor({
      onConfirm: async name => {
        if (!pendingCalculation || !(await saveCalculation(pendingCalculation, name))) return false;
        showInterestResult(pendingCalculation.result);
        pendingCalculation = null;
        return true;
      }
    });
    card.appendChild(nameEditor);
  }

  function makeBalanceLine() {
    const line = document.createElement("div");
    line.className = "ir-field-line";

    const dateInput = makeInput("date");
    dateInput.classList.add("row-date");
    enableAutoAdvance(dateInput, "#mode2-balance-rows", makeBalanceLine);

    const balInput = makeInput("number", "余额");
    balInput.step = "0.01";
    balInput.classList.add("row-balance");
    enableAutoAdvance(balInput, "#mode2-balance-rows", makeBalanceLine);

    const delBtn = document.createElement("button");
    delBtn.textContent = "–";
    delBtn.className = "delete-row-btn";
    delBtn.style.color = "white";
    delBtn.style.background = "crimson";
    delBtn.style.border = "none";
    delBtn.style.borderRadius = "4px";
    delBtn.style.padding = "0 8px";
    delBtn.style.marginLeft = "6px";
    delBtn.style.cursor = "pointer";

    delBtn.addEventListener("click", () => {
      line.remove();
    });

    line.appendChild(dateInput);
    line.appendChild(balInput);
    line.appendChild(delBtn);

    return line;
  }

  function collectBalanceRows(container) {
    const rows = [];
    const lines = Array.from(container.children);

    for (const line of lines) {
      const dateInput = line.querySelector(".row-date");
      const balInput = line.querySelector(".row-balance");

      const date = dateInput.value.trim();
      const bal = balInput.value.trim();

      // Case 1: both empty → skip
      if (date === "" && bal === "") continue;

      // Case 2: one empty → error
      if (date === "" || bal === "") {
        showStatusMessage("请完整填写日期和余额，或留空整行");
        return null;
      }

      // Case 3: valid row
      rows.push({
        date,
        balance: Number(bal)
      });
    }

    rows.sort((a, b) => new Date(a.date) - new Date(b.date));
    return rows;
  }

  // ---------- MODE 3 (DAILY CHANGE) ----------

  function makeMode3MethodSelector() {
    const div = document.createElement("div");
    div.className = "ir-selector-block";

    div.innerHTML = `
      <div class="label">请选择计算方式（二选一）</div>

      <label class="ir-radio">
        <input type="radio" name="m3method" value="start" checked>
        <span>输入第一天的期初余额</span>
      </label>

      <label class="ir-radio">
        <input type="radio" name="m3method" value="end">
        <span>输入最后一天的期末余额</span>
      </label>
    `;

    return div;
  }

  function loadMode3() {
    const content = document.getElementById("mode-content");
    content.innerHTML = "";

    const card = document.createElement("div");
    card.className = "ir-card";
    card.classList.add("ir-mode3-card");
    content.appendChild(card);

    const title = document.createElement("div");
    title.className = "section-title";
    title.textContent = "3) 基于每日变动模式";
    card.appendChild(title);

    card.appendChild(makeInstructions(`
      请输入第一天初始余额，并填写每天的变动金额（+/-）。<br>
      只需填写“有变动的日期”。<br>
      第一行的日期视为开始日期，最后一行视为结束日期。<br>
      空白行将自动跳过。
    `));

    card.appendChild(makeMode3MethodSelector());

    // Balance input
    const balanceLabel = makeLabel("期初余额");
    card.appendChild(balanceLabel);

    const balanceInput = makeInput("number", "例如：10000");
    balanceInput.step = "0.01";
    balanceInput.id = "m3-balance";
    card.appendChild(balanceInput);

    function updateBalanceLabel() {
      const method = document.querySelector(
        'input[name="m3method"]:checked'
      ).value;

      balanceLabel.textContent =
        method === "start"
          ? "期初余额"
          : "期末余额";
    }

    card.querySelectorAll('input[name="m3method"]').forEach(radio => {
      radio.addEventListener("change", updateBalanceLabel);
    });

    updateBalanceLabel();

    // Change rows
    card.appendChild(makeLabel("每日变动（仅输入有变动的日期，但必须包括第一天和最后一天）"));

    const rowsContainer = document.createElement("div");
    rowsContainer.id = "mode3-change-rows";
    rowsContainer.className = "ir-section";
    card.appendChild(rowsContainer);

    rowsContainer.appendChild(makeChangeLine());

    const addBtn = document.createElement("button");
    addBtn.className = "big-button ir-add-btn";
    addBtn.textContent = "＋ 添加一行";
    addBtn.onclick = () => rowsContainer.appendChild(makeChangeLine());
    card.appendChild(addBtn);

    // Interest
    card.appendChild(makeLabel("收到的利息"));
    const interestInput = makeInput("number", "例如：35.27");
    interestInput.step = "0.01";
    card.appendChild(interestInput);

    // Calculate button
    const calcBtn = document.createElement("button");
    calcBtn.className = "big-button primary-btn";
    calcBtn.textContent = "计算利率";
    function calculate() {
      const method = document.querySelector('input[name="m3method"]:checked').value;

      const changeRows = collectChangeRows(rowsContainer);
      if (!changeRows) return null;

      let balanceRows;

      if (method === "start") {
        if (balanceInput.value === "") {
          showStatusMessage("请填写期初余额。");
          return null;
        }

        balanceRows = convertChangesForward(balanceInput.value, changeRows);

      } else {
        if (balanceInput.value === "") {
          showStatusMessage("请填写期末余额。");
          return null;
        }

        balanceRows = convertChangesBackward(balanceInput.value, changeRows);
      }

      if (!balanceRows) return null;

      const result = calculateFromDailyBalances(balanceRows, interestInput.value);
      if (result) {
        result.openingBalance = balanceRows[0].balance;
        result.closingBalance = balanceRows[balanceRows.length - 1].balance;
      }
      return result;
    }

    calcBtn.onclick = () => {
      const result = calculate();
      if (result) showInterestResult(result);
    };
    const saveBtn = document.createElement("button");
    saveBtn.className = "big-button primary-btn";
    saveBtn.textContent = "保存本次计算";
    let pendingCalculation = null;
    saveBtn.onclick = () => {
      const result = calculate();
      if (!result) return;
      const method = document.querySelector('input[name="m3method"]:checked').value;
      const changeRows = collectChangeRows(rowsContainer);
      if (!changeRows) return;
      pendingCalculation = {
        mode: "mode3",
        fields: {
          method,
          balance: balanceInput.value,
          changeRows,
          interest: interestInput.value
        },
        result
      };
      nameEditor.open();
    };
    const actions = document.createElement("div");
    actions.className = "ir-calculation-actions";
    actions.append(calcBtn, saveBtn);
    card.appendChild(actions);
    const nameEditor = createNameEditor({
      onConfirm: async name => {
        if (!pendingCalculation || !(await saveCalculation(pendingCalculation, name))) return false;
        showInterestResult(pendingCalculation.result);
        pendingCalculation = null;
        return true;
      }
    });
    card.appendChild(nameEditor);
  }

  function makeChangeLine() {
    const line = document.createElement("div");
    line.className = "ir-field-line";

    const dateInput = makeInput("date");
    dateInput.classList.add("row-date");

    const changeInput = makeInput("number", "变动金额（+/-）");
    changeInput.step = "0.01";
    changeInput.classList.add("row-change");

    // Delete button
    const delBtn = document.createElement("button");
    delBtn.textContent = "–";
    delBtn.className = "delete-row-btn";
    delBtn.style.color = "white";
    delBtn.style.background = "crimson";
    delBtn.style.border = "none";
    delBtn.style.borderRadius = "4px";
    delBtn.style.padding = "0 8px";
    delBtn.style.marginLeft = "6px";
    delBtn.style.cursor = "pointer";
    delBtn.addEventListener("click", () => line.remove());

    enableAutoAdvance(dateInput, "#mode3-change-rows", makeChangeLine);
    enableAutoAdvance(changeInput, "#mode3-change-rows", makeChangeLine);

    line.appendChild(dateInput);
    line.appendChild(changeInput);
    line.appendChild(delBtn);

    return line;
  }

  function collectChangeRows(container) {
    const rows = [];
    const lines = Array.from(container.children);

    for (const line of lines) {
      const dateInput = line.querySelector(".row-date");
      const changeInput = line.querySelector(".row-change");

      const date = dateInput.value.trim();
      const change = changeInput.value.trim();

      // Case 1: both empty → skip
      if (date === "" && change === "") continue;

      // Case 2: one empty → error
      if (date === "" || change === "") {
        showStatusMessage("请完整填写日期和变动金额，或留空整行。");
        return null;
      }

      // Case 3: valid row
      rows.push({
        date,
        change: Number(change)
      });
    }

    rows.sort((a, b) => new Date(a.date) - new Date(b.date));
    return rows;
  }

  function convertChangesForward(startBalance, changeRows) {
    let current = Number(startBalance);
    const result = [];

    for (const row of changeRows) {
      current += row.change;
      result.push({ date: row.date, balance: current });
    }

    return result;
  }

  function convertChangesBackward(endBalance, changeRows) {
    let current = Number(endBalance);
    const result = [];

    // Walk backwards
    for (let i = changeRows.length - 1; i >= 0; i--) {
      result.push({ date: changeRows[i].date, balance: current });
      current -= changeRows[i].change;
    }

    // Reverse to chronological order
    result.reverse();
    return result;
  }

  // ---------- SHARED CALCULATION ----------

  function calculateFromDailyBalances(balanceRows, interestStr) {
    if (!balanceRows || balanceRows.length === 0) {
      showStatusMessage("请至少输入一行余额数据");
      return null;
    }

    // sort rows by date
    balanceRows.sort((a, b) => new Date(a.date) - new Date(b.date));

    const openingBalance = balanceRows[0].balance;
    const closingBalance = balanceRows[balanceRows.length - 1].balance;

    const startDate = new Date(balanceRows[0].date);
    const endDate = new Date(balanceRows[balanceRows.length - 1].date);

    const interest = Number(interestStr);
    if (!Number.isFinite(interest)) {
      showStatusMessage("请填写有效的利息金额");
      return null;
    }

    // 总天数：首尾都算进去（左闭右闭）
    const totalDays = diffDays(startDate, addDays(endDate, 1));

    let weightedSum = 0;

    for (let i = 0; i < balanceRows.length; i++) {
      const currentDate = new Date(balanceRows[i].date);
      const currentBalance = balanceRows[i].balance;

      let nextDate;
      if (i + 1 < balanceRows.length) {
        // 到下一条记录的前一天为止 → nextDate 本身不算
        nextDate = new Date(balanceRows[i + 1].date);
      } else {
        // 最后一段：到 endDate 当天为止 → 用 endDate+1 做右开端点
        nextDate = addDays(endDate, 1);
      }

      const days = diffDays(currentDate, nextDate); // 左闭右开
      // console.log(currentDate, nextDate, days);
      weightedSum += currentBalance * days;
    }

    const avgDailyBalance = weightedSum / totalDays;
    const dailyRate = interest / (totalDays * avgDailyBalance);

    const year = startDate.getFullYear();
    const annualFactor = isLeapYear(year) ? 366 : 365;
    const annualRate = dailyRate * annualFactor;

    return {
      openingBalance,
      closingBalance,
      totalDays,
      avgDailyBalance,
      dailyRate,
      annualRate
    };
  }

  function addDays(d, n) {
    const r = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    r.setDate(r.getDate() + n);
    return r;
  }

  function diffDays(d1, d2) {
    const msPerDay = 24 * 60 * 60 * 1000;
    const t1 = Date.UTC(d1.getFullYear(), d1.getMonth(), d1.getDate());
    const t2 = Date.UTC(d2.getFullYear(), d2.getMonth(), d2.getDate());
    return Math.floor((t2 - t1) / msPerDay); // 不含 d2 当天
  }

  function isLeapYear(y) {
    return (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
  }

  // ---------- RESULT DISPLAY ----------
  function showInterestResult(result) {
    const content = document.getElementById("mode-content");
    const card = content.querySelector(".ir-card");

    const old = card.querySelector(".ir-result");
    if (old) old.remove();

    const box = document.createElement("div");
    box.className = "ir-result";

    box.innerHTML = `
    <b>期初余额：</b> ${result.openingBalance.toFixed(2)}<br>
    <b>期末余额：</b> ${result.closingBalance.toFixed(2)}<br><br>

    总天数：${result.totalDays}<br>
    平均每日余额：${result.avgDailyBalance.toFixed(2)}<br>
    日利率：${(result.dailyRate * 100).toFixed(6)}%<br>
    年化利率：${(result.annualRate * 100).toFixed(4)}%
  `;

    card.appendChild(box);

    box.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });

    showStatusMessage("计算完成", "success");
  }
}
window.OpenInterestRateCal = OpenInterestRateCal;

function toggleAllRewards(btn, section) {
  const page = document.getElementById("rewards-hub-page");

  const prefix = section === "credit" ? "cc-" : "lp-";

  let all;

  if (section === "credit") {
    // credit card details use cc-xxxx-details
    all = page.querySelectorAll(`[id^="cc-"][id$="-details"]`);
  } else {
    // loyalty programs use <div class="lp-extra">
    all = page.querySelectorAll(".lp-extra");
  }

  const expand = btn.textContent.includes("显示");

  all.forEach(el => {
    if (expand) {
      el.classList.remove("hidden");
    } else {
      el.classList.add("hidden");
    }
  });

  btn.textContent = expand ? "折叠全部" : "显示全部";
}
window.toggleAllRewards = toggleAllRewards;

async function reorderLoyaltyPrograms(repoId, sourceId, targetId, position) {
  const zh = currentLang === "zh";
  const list = settingsMap[repoId]?.accounts?.loyaltyPrograms;
  if (!Array.isArray(list)) throw new Error(zh ? "无法读取排序数据。" : "Sort data is unavailable.");
  const sources = list.filter(item => String(item.id) === sourceId);
  const targets = list.filter(item => String(item.id) === targetId);
  if (sources.length !== 1 || targets.length !== 1 || sources[0] === targets[0]) {
    throw new Error(zh ? "项目已更改，请刷新后重试。" : "Items have changed. Refresh and try again.");
  }
  const original = [...list];
  const previousUpdatedAt = settingsMap[repoId].updatedAt;
  list.splice(list.indexOf(sources[0]), 1);
  list.splice(list.indexOf(targets[0]) + (position === "after" ? 1 : 0), 0, sources[0]);
  const expected = JSON.stringify(list.map(item => item.id));
  settingsMap[repoId].updatedAt = Math.max(Date.now(), (settingsMap[repoId].updatedAt || 0) + 1);
  try {
    await saveLocalJsonData("ledger-settings.json", settingsMap);
  } catch (error) {
    list.splice(0, list.length, ...original);
    settingsMap[repoId].updatedAt = previousUpdatedAt;
    throw error;
  }
  queueSyncChange({ repoId }, `调整顺序：${sources[0].name}`, `Reordered: ${sources[0].name}`);
  const synced = settingsMap[repoId]?.accounts?.loyaltyPrograms;
  if (!synced || JSON.stringify(synced.map(item => item.id)) !== expected) {
    throw new Error(zh ? "同步覆盖了排序，请检查同步状态。" : "Sync overwrote the order. Check sync status.");
  }
}

function renderRewardsHubCreditCards() {
  const container = document.getElementById("rewards-hub-creditcards");
  container.innerHTML = "";

  for (const repoId in settingsMap) {
    const repo = settingsMap[repoId];
    const list = repo.accounts?.creditCards || [];

    list.forEach(acc => {
      const subs = acc["sub-accounts"] || [];

      const today = getTodayInTimeZone(acc.timeZoneOffset);
      const statementDay = acc.statementDate;
      const dueDay = acc.dueDate;

      let dueWarning = "";

      if (statementDay && dueDay) {
        const { cycleStart, cycleEnd, dueDate } =
          getCycleDates(statementDay, dueDay, acc.timeZoneOffset, today);

        const paid = isCyclePaid(repoId, "creditCards", acc.id, cycleStart);

        if (!paid) {
          const diffDays = (dueDate - today) / 86400000;
          let redness = 0;

          if (diffDays < 0) {
            const daysOver = Math.abs(diffDays);
            const text = currentLang === "zh"
              ? `已逾期 ${daysOver} 天`
              : `Overdue ${daysOver} days`;

            dueWarning = `
              <span class="due-warning"
                    onclick="showPage('account-detail', '${acc.name}', { activeRepoId: '${repoId}', accountType: 'creditCards', accountId: '${acc.id}' })"
                    style="background-color: var(--red); color: white; cursor: pointer;">
                ${text}
              </span>
            `;

          } else {
            redness = Math.max(0, Math.min((15 - diffDays) / 15, 1));
            const bg = `color-mix(in srgb, var(--red) ${redness * 100}%, var(--card))`;

            const text = currentLang === "zh"
              ? `${diffDays} 天后到期`
              : `Due in ${diffDays} days`;

            const textColor = redness > 0.6 ? "white" : "var(--text)";

            dueWarning = `
              <span class="due-warning"
                    onclick="showPage('account-detail', '${acc.name}', { activeRepoId: '${repoId}', accountType: 'creditCards', accountId: '${acc.id}' })"
                    style="background-color: ${bg}; color: ${textColor}; cursor: pointer;">
                ${text}
              </span>
            `;
          }
        }
      }

      // --- 主账户行（点击展开/折叠） ---
      const mainId = `cc-${acc.id}-details`;

      container.innerHTML += `
        <div class="reward-card-item"
             onclick="document.getElementById('${mainId}').classList.toggle('hidden')">
          <div class="reward-card-name">${acc.name}</div>
          ${dueWarning}
        </div>

        <div id="${mainId}" class="hidden"></div>
      `;

      // --- benefits + subaccounts (initially hidden) ---
      const detailsContainer = document.getElementById(mainId);

      subs.forEach(sub => {
        detailsContainer.innerHTML += `
          <div class="reward-card-item reward-card-sub">
            <div class="reward-card-name">benefits: ${sub.name}</div>
          </div>
        `;
      });
    });
  }
}

async function renderRewardsHubLoyaltyPrograms() {
  const container = document.getElementById("rewards-hub-loyaltyprograms");
  container.innerHTML = "";
  const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
  const sortMode = ["custom", "az", "expiry"].includes(personalSettings?.loyaltySortMode)
    ? personalSettings.loyaltySortMode : "custom";
  updateLoyaltySortControls(sortMode);
  const customSort = sortMode === "custom";
  for (const repoId in settingsMap) {
    const repo = settingsMap[repoId];
    const programs = await getSortedPrograms(repo);

    for (const p of programs) {
      // --- compute expiry warning ---
      let expiryText = "";
      let warningText = "";

      const daysToWarn = 90;

      if (p.expiry) {
        const today = getTodayInTimeZone(p.timeZoneOffset);
        const exp = parseCalendarDate(p.expiry);
        const diffDays = exp ? (exp - today) / 86400000 : null;

        if (diffDays !== null && diffDays < 0) {
          // 已过期
          const daysOver = Math.abs(diffDays);
          warningText = `
            <span class="due-warning"
                  style="background-color: var(--red); color: white;">
              已过期 ${daysOver} 天
            </span>
          `;
        } else if (diffDays !== null && diffDays <= daysToWarn) {
          // 3 个月内 → 使用 redness 渐变
          const redness = Math.max(0, Math.min((daysToWarn - diffDays) / daysToWarn, 1));
          const bg = `color-mix(in srgb, var(--red) ${redness * 100}%, var(--card))`;
          const textColor = redness > 0.6 ? "white" : "var(--text)";

          warningText = `
            <span class="due-warning"
                  style="background-color: ${bg}; color: ${textColor};">
              ${diffDays} 天后过期
            </span>
          `;
        }

        expiryText = `<span class="lp-expiry">到期日：${p.expiry}</span>`;
      }

      container.innerHTML += `
        <div class="reward-account-item" data-id="${p.id}" data-repo="${repoId}">
          
          <div class="reward-view-mode" onclick="toggleLoyaltyExpand('${p.id}', '${repoId}', event)">
            <div class="lp-row">
              ${expiryText}
              <span class="lp-name">${p.name}</span>${warningText}
            </div>

            <div class="lp-extra hidden">
              ${p.number ? `
                <div class="lp-barcode-toggle">
                  <div class="lp-barcode-left">
                    <div class="reward-account-number">会员号：${p.number}</div>
                  </div>

                  <div class="lp-barcode-right">
                    <button class="lp-showbarcode-btn"
                      onclick="showBarcode('${p.id}', '${repoId}', event)">
                      Show Barcode
                    </button>
                  </div>
                </div>
                <div class="lp-barcode-wrapper hidden" onclick="hideBarcode('${p.id}', '${repoId}', event)">
                  <img
                    class="lp-barcode"
                    src="https://barcode.tec-it.com/barcode.ashx?data=${encodeURIComponent(p.number)}&code=Code128&dpi=96"
                  >
                </div>
              ` : ""}
              ${p.details ? `<div class="reward-account-details">${p.details}</div>` : ""}

              <div class="lp-edit-row">
                <button class="section-edit-btn"
                  onclick="enterLoyaltyEditMode('${p.id}', '${repoId}', event)">
                  编辑
                </button>
              </div>
            </div>
          </div>

          <div class="reward-edit-mode hidden"></div>
        </div>
      `;
    }
  }
  if (customSort) {
    container.querySelectorAll(".reward-account-item").forEach(card => {
      attachCardSorting(card, {
        list: container,
        selector: ".reward-account-item",
        longPressTime: 500,
        startOnMoveAfterLongPress: true,
        canStart: e => !e.target.closest("button, input, textarea, select, .reward-edit-mode, .lp-barcode-wrapper"),
        onDrop: async (target, position) => {
          if (target.dataset.repo !== card.dataset.repo) {
            throw new Error(currentLang === "zh" ? "只能在同一账本内排序。" : "Only items in the same ledger can be reordered.");
          }
          await reorderLoyaltyPrograms(card.dataset.repo, card.dataset.id, target.dataset.id, position);
          const expanded = [...container.querySelectorAll(".reward-account-item")]
            .filter(item => !item.querySelector(".lp-extra")?.classList.contains("hidden"))
            .map(item => [item.dataset.repo, item.dataset.id]);
          await renderRewardsHubLoyaltyPrograms();
          container.querySelectorAll(".reward-account-item").forEach(item => {
            if (expanded.some(([repo, id]) => item.dataset.repo === repo && item.dataset.id === id)) {
              item.querySelector(".lp-extra")?.classList.remove("hidden");
            }
          });
        }
      });
    });
  }
}

function updateLoyaltySortControls(sortMode) {
  const t = translations[currentLang];
  const labels = { custom: t.loyaltySortCustom, az: "A-Z", expiry: t.loyaltySortExpiry };
  const button = document.getElementById("lp-sort-btn");
  if (!button) return;
  button.textContent = `${t.loyaltySort}: ${labels[sortMode]}`;
  document.querySelectorAll("#lp-sort-popup .lp-sort-option").forEach(option => {
    const selected = option.dataset.sortMode === sortMode;
    option.setAttribute("aria-checked", String(selected));
    option.classList.toggle("selected", selected);
  });
}

function closeLoyaltySortOptions() {
  const popup = document.getElementById("lp-sort-popup");
  popup?.classList.remove("show");
  document.getElementById("lp-sort-btn")?.setAttribute("aria-expanded", "false");
}

function showSortOptions() {
  const popup = document.getElementById("lp-sort-popup");
  const btn = document.getElementById("lp-sort-btn");
  if (popup.classList.contains("show")) {
    closeLoyaltySortOptions();
    return;
  }

  popup.classList.remove("opens-up", "align-left");
  popup.classList.add("show");
  btn.setAttribute("aria-expanded", "true");
  const scrollRect = document.getElementById("rewards-hub-scroll").getBoundingClientRect();
  const buttonRect = btn.getBoundingClientRect();
  const scale = buttonRect.width / btn.offsetWidth;
  if (buttonRect.bottom + popup.offsetHeight * scale > scrollRect.bottom &&
      buttonRect.top - popup.offsetHeight * scale >= scrollRect.top) {
    popup.classList.add("opens-up");
  }
  if (popup.getBoundingClientRect().left < scrollRect.left) popup.classList.add("align-left");
}
window.showSortOptions = showSortOptions;

document.addEventListener("click", e => {
  const control = document.querySelector(".lp-sort-control");
  if (control && !control.contains(e.target)) closeLoyaltySortOptions();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && document.getElementById("lp-sort-popup")?.classList.contains("show")) {
    closeLoyaltySortOptions();
    document.getElementById("lp-sort-btn")?.focus();
  }
});

async function setLoyaltySortMode(sortMode) {
  closeLoyaltySortOptions();
  try {
    const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
    if (!personalSettings) throw new Error("Personal settings are unavailable");
    personalSettings.loyaltySortMode = sortMode;
    personalSettings.updatedAt = nextSyncTimestamp(personalSettings.updatedAt ?? 0);

    await saveLocalJsonData("ledger-personal-settings.json", personalSettings);
  } catch (error) {
    console.error("Failed to change loyalty sort mode", error);
    showStatusMessage(currentLang === "zh" ? "更改会员排序方式失败。" : "Failed to change loyalty sort mode.", "error", 8000);
    return;
  }
  updateLoyaltySortControls(sortMode);
  try {
    queueSyncChange({ syncPersonalSettings: true }, "更改会员排序方式", "Changed loyalty sort mode");
  } catch (error) {
    console.error("Loyalty sort mode was saved but could not be queued for sync", error);
  }
  try {
    await renderRewardsHubLoyaltyPrograms();
  } catch (error) {
    console.error("Failed to render loyalty programs after changing sort mode", error);
    showStatusMessage(currentLang === "zh" ? "排序方式已保存，但会员计划刷新失败。" : "Sort mode saved, but loyalty programs could not be refreshed.", "error", 8000);
  }
}
window.setLoyaltySortMode = setLoyaltySortMode;

async function getSortedPrograms(repo) {
  let programs = [...(repo.accounts.loyaltyPrograms || [])];

  const personalSettings = await loadLocalJsonData("ledger-personal-settings.json", null);
  const sortMode = personalSettings.loyaltySortMode || "custom"; // default

  switch (sortMode) {
    case "az":
      programs.sort((a, b) => a.name.localeCompare(b.name));
      break;

    case "expiry":
      programs.sort((a, b) => {
        const da = a.expiry ? new Date(a.expiry) : Infinity;
        const db = b.expiry ? new Date(b.expiry) : Infinity;
        return da - db;
      });
      break;

    case "custom":
    default:
      // custom = use array order directly
      break;
  }

  return programs;
}

function toggleAddLoyaltyForm() {
  const repoList = selectedRepos.ledgerRepos;

  const form = document.getElementById("loyalty-add-form");

  if (!form.classList.contains("hidden")) {
    form.classList.add("hidden");
    form.innerHTML = "";
    return;
  }

  form.classList.remove("hidden");
  form.scrollIntoView({ behavior: "smooth", block: "start" }); // Scroll to the form

  form.innerHTML = `
    <div class="loyalty-add-container">

      <div class="loyalty-fields">
        <div class="loyalty-field">
          <span class="loyalty-field-label">名称</span>
          <div class="loyalty-name-control">
            <input id="loyalty-name" class="loyalty-input" aria-label="名称" required>
          </div>
        </div>

      ${repoList.length > 1 ? `
        <div class="loyalty-repo-row">
          <select id="loyalty-repo-select" class="loyalty-input">
          <option value="">选择保存的账本</option>
          ${repoList
        .map(repo => `<option value="${repo.id}">${repo.name}</option>`)
        .join("")}
          </select>
        </div>
      ` : ""}

        <div class="loyalty-field">
          <span class="loyalty-field-label">会员号</span>
          <input id="loyalty-number" class="loyalty-input" aria-label="会员号">
        </div>
        <div class="loyalty-field">
          <span class="loyalty-field-label">日期</span>
          <div class="loyalty-date-field">
            <input id="loyalty-expiry" class="loyalty-input" type="text" placeholder="YYYY-MM-DD" aria-label="日期，格式 YYYY-MM-DD" oninput="syncLoyaltyDatePicker(this)">
            <button type="button" class="loyalty-date-button" aria-label="选择日期" onclick="openLoyaltyDatePicker(this)">📅</button>
            <input class="loyalty-date-picker" type="date" aria-label="选择日期" tabindex="-1" onchange="syncLoyaltyDate(this)">
          </div>
        </div>
        <div class="loyalty-field">
          <label class="loyalty-field-label" for="loyalty-timezone">${currentLang === "en" ? "Time zone" : "时区"}</label>
          <select id="loyalty-timezone" class="loyalty-input">${timeZoneOptions()}</select>
        </div>
        <div class="loyalty-field loyalty-field-top">
          <span class="loyalty-field-label">备注</span>
          <textarea id="loyalty-details" class="loyalty-textarea" aria-label="备注" oninput="resizeLoyaltyTextarea(this)"></textarea>
        </div>
      </div>

      <div class="loyalty-add-footer">
        <button class="section-edit-btn" onclick="saveNewLoyaltyProgram()">保存</button>
        <button class="section-edit-btn loyalty-cancel-btn" onclick="cancelAddLoyaltyForm()">
          取消
        </button>
      </div>
    </div>
  `;
  resizeLoyaltyTextarea(form.querySelector(".loyalty-textarea"));
}
window.toggleAddLoyaltyForm = toggleAddLoyaltyForm;

async function saveNewLoyaltyProgram() {
  const name = document.getElementById("loyalty-name").value.trim();
  const number = document.getElementById("loyalty-number").value.trim();
  const expiry = document.getElementById("loyalty-expiry").value.trim();
  const timeZoneOffset = document.getElementById("loyalty-timezone").value;
  const details = document.getElementById("loyalty-details").value.trim();
  const repoId = selectedRepos.ledgerRepos.length === 1
    ? selectedRepos.ledgerRepos[0].id
    : document.getElementById("loyalty-repo-select").value;

  if (!name) {
    showStatusMessage("名称是必填项", "error");
    return;
  }

  if (expiry && !parseCalendarDate(expiry)) {
    showStatusMessage(currentLang === "en" ? "Enter a valid date (YYYY-MM-DD)" : "请输入有效日期（YYYY-MM-DD）", "error");
    return;
  }

  if (!repoId) {
    showStatusMessage("请选择要保存到的账本", "error");
    return;
  }

  const repo = settingsMap[repoId];

  const newId = "lp-" + Date.now();

  repo.accounts.loyaltyPrograms.push({
    id: newId,
    name,
    number,
    expiry,
    timeZoneOffset,
    details
  });

  settingsMap[repoId].updatedAt = nextSyncTimestamp(settingsMap[repoId].updatedAt ?? 0);
  await saveLocalJsonData("ledger-settings.json", settingsMap);
  queueSyncChange({ repoId }, `新增会员：${name}`, `Added loyalty program: ${name}`);

  // Re-render loyalty section
  await renderRewardsHubLoyaltyPrograms();

  // Collapse form
  const form = document.getElementById("loyalty-add-form");
  form.classList.add("hidden");
  form.innerHTML = "";
}
window.saveNewLoyaltyProgram = saveNewLoyaltyProgram;

function syncLoyaltyDate(datePicker) {
  const dateField = datePicker.closest(".loyalty-date-field");
  dateField.querySelector(".loyalty-input").value = datePicker.value;
}
window.syncLoyaltyDate = syncLoyaltyDate;

function openLoyaltyDatePicker(button) {
  const datePicker = button.parentElement.querySelector(".loyalty-date-picker");
  if (typeof datePicker.showPicker === "function") {
    datePicker.showPicker();
  } else {
    datePicker.click();
  }
}
window.openLoyaltyDatePicker = openLoyaltyDatePicker;

function syncLoyaltyDatePicker(dateInput) {
  const dateField = dateInput.closest(".loyalty-date-field");
  dateField.querySelector(".loyalty-date-picker").value = dateInput.value.trim();
}
window.syncLoyaltyDatePicker = syncLoyaltyDatePicker;

function resizeLoyaltyTextarea(textarea) {
  textarea.style.height = "auto";
  textarea.style.height = `${textarea.scrollHeight}px`;
}
window.resizeLoyaltyTextarea = resizeLoyaltyTextarea;

function toggleLoyaltyExpand(id, repoId, event) {
  event.stopPropagation();

  const item = document.querySelector(`.reward-account-item[data-id="${id}"][data-repo="${repoId}"]`);
  const extra = item.querySelector(".lp-extra");

  extra.classList.toggle("hidden");
}
window.toggleLoyaltyExpand = toggleLoyaltyExpand;

function showBarcode(id, repoId, event) {
  event.stopPropagation(); // prevent entering edit mode

  const item = document.querySelector(`.reward-account-item[data-id="${id}"][data-repo="${repoId}"]`);
  const btn = item.querySelector(".lp-showbarcode-btn");
  const barcode = item.querySelector(".lp-barcode-wrapper");

  btn.classList.add("hidden");
  barcode.classList.remove("hidden");
}
window.showBarcode = showBarcode;

function hideBarcode(id, repoId, event) {
  event.stopPropagation(); // prevent entering edit mode

  const item = document.querySelector(`.reward-account-item[data-id="${id}"][data-repo="${repoId}"]`);
  const btn = item.querySelector(".lp-showbarcode-btn");
  const barcode = item.querySelector(".lp-barcode-wrapper");

  barcode.classList.add("hidden");
  btn.classList.remove("hidden");
}
window.hideBarcode = hideBarcode;

function cancelAddLoyaltyForm() {
  const form = document.getElementById("loyalty-add-form");
  form.classList.add("hidden");
  form.innerHTML = "";
}
window.cancelAddLoyaltyForm = cancelAddLoyaltyForm;

function enterLoyaltyEditMode(id, repoId) {
  event.stopPropagation();

  console.log(settingsMap)
  const item = document.querySelector(`.reward-account-item[data-id="${id}"][data-repo="${repoId}"]`);
  const view = item.querySelector(".reward-view-mode");
  const edit = item.querySelector(".reward-edit-mode");

  // Always load fresh data
  const repo = settingsMap[repoId];
  const p = repo.accounts.loyaltyPrograms.find(x => x.id === id);

  edit.innerHTML = `
    <div class="loyalty-fields">
      <div class="loyalty-field">
        <span class="loyalty-field-label">名称</span>
        <div class="loyalty-name-control">
          <input class="loyalty-input" value="${p.name}" aria-label="名称" data-field="name">
        </div>
      </div>

      <div class="loyalty-field">
        <span class="loyalty-field-label">会员号</span>
        <input class="loyalty-input" value="${p.number || ""}" aria-label="会员号" data-field="number">
      </div>
      <div class="loyalty-field">
        <span class="loyalty-field-label">日期</span>
        <div class="loyalty-date-field">
          <input class="loyalty-input" value="${p.expiry || ""}" type="text" placeholder="YYYY-MM-DD" aria-label="日期，格式 YYYY-MM-DD" data-field="expiry" oninput="syncLoyaltyDatePicker(this)">
          <button type="button" class="loyalty-date-button" aria-label="选择日期" onclick="openLoyaltyDatePicker(this)">📅</button>
          <input class="loyalty-date-picker" value="${p.expiry || ""}" type="date" aria-label="选择日期" tabindex="-1" onchange="syncLoyaltyDate(this)">
        </div>
      </div>
      <div class="loyalty-field">
        <span class="loyalty-field-label">${currentLang === "en" ? "Time zone" : "时区"}</span>
        <select class="loyalty-input" data-field="timeZoneOffset" aria-label="${currentLang === "en" ? "Time zone" : "时区"}">${timeZoneOptions(p.timeZoneOffset)}</select>
      </div>
      <div class="loyalty-field loyalty-field-top">
        <span class="loyalty-field-label">备注</span>
        <textarea class="loyalty-textarea" aria-label="备注" data-field="details" oninput="resizeLoyaltyTextarea(this)">${p.details || ""}</textarea>
      </div>
    </div>

    <div class="reward-edit-footer">
      <button class="section-edit-btn" onclick="saveLoyaltyEdit('${p.id}', '${repoId}')">保存</button>
      <button class="section-edit-btn loyalty-cancel-btn" onclick="cancelLoyaltyEdit('${p.id}', '${repoId}')">取消</button>
      <button class="section-delete-btn" onclick="deleteLoyaltyProgram('${p.id}', '${repoId}')">删除</button>
    </div>
  `;

  view.classList.add("hidden");
  edit.classList.remove("hidden");
  resizeLoyaltyTextarea(edit.querySelector(".loyalty-textarea"));
}
window.enterLoyaltyEditMode = enterLoyaltyEditMode;

function cancelLoyaltyEdit(id, repoId) {
  const item = document.querySelector(`.reward-account-item[data-id="${id}"][data-repo="${repoId}"]`);
  item.querySelector(".reward-edit-mode").classList.add("hidden");
  item.querySelector(".reward-view-mode").classList.remove("hidden");
}
window.cancelLoyaltyEdit = cancelLoyaltyEdit;

async function saveLoyaltyEdit(id, repoId) {
  const repo = settingsMap[repoId];
  const programs = repo.accounts.loyaltyPrograms;

  const item = document.querySelector(`.reward-account-item[data-id="${id}"][data-repo="${repoId}"]`);
  const fields = item.querySelectorAll("[data-field]");

  const updated = {};
  fields.forEach(f => {
    updated[f.dataset.field] = f.value.trim();
  });

  if (updated.expiry && !parseCalendarDate(updated.expiry)) {
    showStatusMessage(currentLang === "en" ? "Enter a valid date (YYYY-MM-DD)" : "请输入有效日期（YYYY-MM-DD）", "error");
    return;
  }

  const p = programs.find(x => x.id === id);
  Object.assign(p, updated);

  settingsMap[repoId].updatedAt = nextSyncTimestamp(settingsMap[repoId].updatedAt ?? 0);
  await saveLocalJsonData("ledger-settings.json", settingsMap);
  queueSyncChange({ repoId }, `修改会员：${p.name}`, `Edited loyalty program: ${p.name}`);

  await renderRewardsHubLoyaltyPrograms();
}
window.saveLoyaltyEdit = saveLoyaltyEdit;

async function deleteLoyaltyProgram(id, repoId) {
  const repo = settingsMap[repoId];
  const programs = repo.accounts.loyaltyPrograms;

  repo.accounts.loyaltyPrograms = programs.filter(p => p.id !== id);

  settingsMap[repoId].updatedAt = nextSyncTimestamp(settingsMap[repoId].updatedAt ?? 0);
  await saveLocalJsonData("ledger-settings.json", settingsMap);
  queueSyncChange({ repoId }, `删除会员：${programs.find(item => item.id === id)?.name || id}`, `Deleted loyalty program: ${programs.find(item => item.id === id)?.name || id}`);

  await renderRewardsHubLoyaltyPrograms();
}
window.deleteLoyaltyProgram = deleteLoyaltyProgram;