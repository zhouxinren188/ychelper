'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');
const {
  applyProgress,
  createTask,
  findMatchingShopValue,
  formatConfiguration,
  formatTimeRange,
  getAutomationDueState,
  getProgressText,
  getPublishDetail,
  getPublishStatusLabel,
  getStatusLabel,
  mountTaskUi,
  normalizeTask,
  normalizeTasks,
  resolveWarehouseValue,
  toJdHighResolutionImageUrl
} = require('../src/js/shopGoodsTaskState');

const root = path.join(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'src', 'js', 'renderer.js'), 'utf8');
const taskUiSource = fs.readFileSync(path.join(root, 'src', 'js', 'shopGoodsTaskState.js'), 'utf8');
const taskStyles = fs.readFileSync(path.join(root, 'src', 'css', 'shop-goods-tasks.css'), 'utf8');
const appStyles = fs.readFileSync(path.join(root, 'src', 'css', 'style.css'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const officialInfoCapture = fs.readFileSync(
  path.join(root, 'src', 'js', 'shopOfficialInfoCapture.js'),
  'utf8'
);

assert.match(main, /const MAX_SHOP_ACCOUNTS = 1000;/,
  '快速打标应允许保存最多1000个店铺账号');
assert.match(main, /list\.length >= MAX_SHOP_ACCOUNTS[\s\S]*最多保存\$\{MAX_SHOP_ACCOUNTS\}个店铺账号/,
  '新增店铺必须使用统一的快速打标店铺上限');
assert.match(officialInfoCapture, /NavigationFacade\.findShopInfo/,
  '登录店铺后必须通过官方店铺资料接口获取真实名称');
assert.match(officialInfoCapture, /Network\.responseReceived/,
  '必须监听京麦页面自己发出的官方店铺资料响应');
assert.match(officialInfoCapture, /Network\.getResponseBody/,
  '必须直接接收京麦页面自己发出的官方店铺资料响应');
assert.doesNotMatch(officialInfoCapture, /ParamsSign|getJsToken|querySelector|textContent|document\.title/,
  '店铺资料获取不得自行复制签名或读取页面DOM兜底');
assert.doesNotMatch(main, /requestShopOfficialInfoWithRetry|buildShopOfficialInfoRequestScript/,
  '主流程不得再等待页面动态签名组件');
assert.doesNotMatch(main, /await officialInfoCapture\.ready/,
  '店铺资料监听初始化不得阻塞登录页首次导航');
assert.match(main, /officialInfoCapture\.ready\.catch[\s\S]*loadShopLoginEntry\(shopLoginWindow\)/,
  '登录窗口必须在后台启动监听后立即加载京东官方登录入口');
assert.match(main, /SHOP_LOGIN_ENTRY_URL = 'https:\/\/passport\.jd\.com\/common\/loginPage\?from=jzt&ReturnUrl='/,
  '重新登录必须从京东 JZT 官方入口进入并保留既有登录环境');
assert.match(main, /officialLoginAccount: officialInfo\.loginAccount[\s\S]*vendorId: vendorIdentity\.vendorId[\s\S]*officialShopId: officialInfo\.officialShopId/,
  '店铺账号必须分别保存登录账号、商家ID和店铺ID');
assert.match(main, /const vendorId = String\(identity\?\.currentVendor\?\.vendorId \|\| ''\)\.trim\(\)/,
  '商品导入所需商家ID必须来自免h5st的登录身份接口');
const validateShopSessionStart = main.indexOf('async function validateShopSession() {');
const validateShopSessionEnd = main.indexOf('function buildShopLoginAutofillScript', validateShopSessionStart);
assert(validateShopSessionStart >= 0 && validateShopSessionEnd > validateShopSessionStart,
  '缺少店铺会话校验函数');
const validateShopSessionSource = main.slice(validateShopSessionStart, validateShopSessionEnd);
assert.doesNotMatch(validateShopSessionSource, /requestShopOfficialInfoWithRetry|ensureShopPageWindow/,
  '选择店铺时不得加载后台页面或重复请求店铺资料接口');
assert.match(validateShopSessionSource, /storedVendorId && storedVendorId !== currentVendorId/,
  '选择店铺时必须核对已保存vendorId与当前登录身份');
assert.match(main, /const identityBindingMatches = vendorIdentity\.state === 'authenticated'[\s\S]*currentVendorId === storedVendorId[\s\S]*storedShopName/,
  '重新登录已有店铺时应通过vendorId恢复已绑定的店铺资料');
assert.match(main, /const vendorIdMap = \{\};[\s\S]*老版本账号没有单独保存 vendorId[\s\S]*\{ \.\.\.account, vendorId \}/,
  '在线状态检测必须为旧账号自动补齐vendorId');
assert.doesNotMatch(main, /MyShopInfoProvider\.getShopCardInfo|SHOP_CARD_H5ST_APP_ID/,
  '登录资料获取不得依赖需要h5st的资料卡接口');
assert.doesNotMatch(main, /shop-base-name|shop-base__right-title-name/,
  '店铺名称不得再从页面DOM读取');
assert.doesNotMatch(main, /shopLoginName = name \|\| \(pendingShopCredentials/,
  '官方接口未返回店名时不得使用手工名称或登录名兜底');
assert.match(renderer, /let smShopSaveInProgress = false;/,
  '店铺保存流程必须具备防重复提交状态');
assert.match(renderer, /runSmShopSubmission\(saveSmShop\)/,
  '保存店铺按钮必须通过防重复提交入口执行');
assert.match(renderer, /runSmShopSubmission\(handleSmEditShopLogin\)/,
  '登录并保存按钮必须通过防重复提交入口执行');
const shopAccountAction = renderer.match(
  /async function openShopAccountAction\(account, preferBackend\) \{([\s\S]*?)\n\}/
);
assert(shopAccountAction, '缺少店铺登录与进入后台的统一操作入口');
assert.match(shopAccountAction[1], /if \(preferBackend\) \{[\s\S]*switchShopAccount\(account\)/,
  '只有进入后台时才应先检测现有店铺会话');
assert(shopAccountAction[1].indexOf('if (preferBackend)')
  < shopAccountAction[1].indexOf('switchShopAccount(account)'),
  '重新登录不得在打开登录窗口前先触发账号状态检测');
assert.match(renderer, /updateSmLoginStatus\(false, '', 'login-open'\)[\s\S]*openShopLogin/,
  '重新登录时应显示等待登录，而不是先标记为离线');
assert.match(renderer, /smSelectedShopState === 'login-open'[\s\S]*重新打开登录/,
  '登录窗口打开后应允许用户重新打开窗口');

const task = createTask({
  accountId: 'shop-1',
  shopName: '测试店铺',
  params: {
    accountId: 'shop-1',
    dateFrom: '2026-09-01T00:00',
    dateTo: '2026-09-10T23:59',
    priceMin: '50',
    priceMax: '999',
    goodsStatus: '售卖中'
  },
  qtyMode: 'N个',
  qtyCount: 10
}, {
  now: Date.UTC(2026, 8, 10, 0, 0, 0),
  random: () => 0.5
});

assert.strictEqual(task.status, 'queued');
assert.strictEqual(task.accountId, 'shop-1');
assert.strictEqual(formatTimeRange(task), '2026-09-01 00:00 至 2026-09-10 23:59');
assert.strictEqual(
  formatConfiguration(task),
  '¥50 至 ¥999 · 售卖中 · 每个SPU随机10个SKU'
);
assert.strictEqual(getStatusLabel(task.status), '排队中');
assert.strictEqual(getProgressText(task), '等待开始采集');
assert.strictEqual(task.publishStatus, 'unpublished');
assert.strictEqual(getPublishStatusLabel(task), '未发布');
assert.strictEqual(getPublishDetail(task), '等待选择');
const autoTask = createTask({
  accountId: 'shop-auto',
  shopName: '自动店铺',
  source: 'auto',
  automationRunDate: '2026-09-10',
  params: { accountId: 'shop-auto' }
});
assert.strictEqual(autoTask.source, 'auto');
assert.strictEqual(autoTask.automationRunDate, '2026-09-10');
assert.strictEqual(getAutomationDueState({
  enabled: true,
  startTime: '02:00',
  catchUpMissed: true,
  scheduleActivatedAt: new Date(2026, 8, 9, 18, 0).toISOString()
}, new Date(2026, 8, 10, 2, 1), new Date(2026, 8, 10, 2, 1)).due, true,
'允许补跑时，超过每日时间必须触发当天批次');
assert.strictEqual(getAutomationDueState({
  enabled: true,
  startTime: '02:00',
  catchUpMissed: true,
  scheduleActivatedAt: new Date(2026, 8, 10, 3, 0).toISOString()
}, new Date(2026, 8, 10, 3, 1), new Date(2026, 8, 10, 1, 0)).due, false,
'当天设定时间已过后才开启，不得把当天误判为漏跑');
assert.strictEqual(getAutomationDueState({
  enabled: true,
  startTime: '02:00',
  catchUpMissed: true,
  scheduleActivatedAt: new Date(2026, 8, 10, 3, 0).toISOString()
}, new Date(2026, 8, 11, 2, 1), new Date(2026, 8, 10, 1, 0)).due, true,
'设定时间已过后开启的计划，应从下一天的设定时间开始执行');
assert.strictEqual(getAutomationDueState({
  enabled: true,
  startTime: '02:00',
  catchUpMissed: false
}, new Date(2026, 8, 10, 3, 0), new Date(2026, 8, 10, 2, 30)).due, false,
'关闭补跑且软件在执行时间后才启动时，当天不得补跑');
assert.strictEqual(getAutomationDueState({
  enabled: true,
  startTime: '02:00',
  catchUpMissed: false,
  lastRunDate: '2026-09-10'
}, new Date(2026, 8, 10, 3, 0), new Date(2026, 8, 10, 1, 0)).due, false,
'同一天已经建立批次后不得重复触发');
assert.strictEqual(findMatchingShopValue('测试店铺', [
  { value: 'target-1', label: '测试店铺（商家编号1）' },
  { value: 'target-2', label: '测试店铺旗舰店（商家编号2）' }
]), 'target-1', '源店铺名称必须精确匹配同名商家端店铺');
assert.strictEqual(findMatchingShopValue('测试店', [
  { value: 'target-1', label: '测试店铺（商家编号1）' }
]), '', '相似店名不得被自动误匹配');
assert.strictEqual(findMatchingShopValue('已经改名的店铺', [
  { value: 'CSP0020000456983', spShopNo: '156339671', label: '锦选社日用品店（156339671）' },
  { value: 'CSP0020000543757', spShopNo: '157816689', label: '兔乐兔店（157816689）' }
], '157816689'), 'CSP0020000543757', '商家ID应通过spShopNo精确匹配商家端目标店铺');
assert.strictEqual(findMatchingShopValue('不存在的店铺名称', [
  { value: '157816689', spShopNo: '999999999', label: '其他店铺（999999999）' }
], '157816689'), '', '店铺ID与商家ID不能混用进行目标店铺匹配');
const warehouseOptions = [
  { value: 'warehouse-1', label: '一号仓' },
  { value: 'warehouse-2', label: '二号仓' }
];
assert.strictEqual(resolveWarehouseValue({
  preferredId: 'warehouse-2',
  defaultId: 'warehouse-1',
  options: warehouseOptions
}), 'warehouse-2', '已确认过的发布配置优先于店铺默认仓库');
assert.strictEqual(resolveWarehouseValue({
  defaultId: 'warehouse-1',
  options: warehouseOptions
}), 'warehouse-1', '没有发布配置时必须采用源店铺默认仓库');
assert.strictEqual(resolveWarehouseValue({
  defaultId: 'missing',
  options: [{ value: 'warehouse-only', label: '唯一仓库' }]
}), 'warehouse-only', '默认仓库不可用但只有一个仓库时应安全选择唯一仓库');
assert.strictEqual(resolveWarehouseValue({ defaultId: 'missing', options: warehouseOptions }), '',
  '默认仓库不可用且有多个仓库时必须留给用户选择');
assert.strictEqual(
  toJdHighResolutionImageUrl('https://img10.360buyimg.com/n5/s54x54_jfs/t1/example.jpg'),
  'https://img10.360buyimg.com/n0/jfs/t1/example.jpg',
  '京东低清尺寸图片必须转换为高清预览地址'
);
assert.strictEqual(
  toJdHighResolutionImageUrl('//img10.360buyimg.com/n2/jfs/t1/example.jpg'),
  'https://img10.360buyimg.com/n0/jfs/t1/example.jpg',
  '京东协议相对图片必须转换为 HTTPS 高清预览地址'
);
assert.strictEqual(
  toJdHighResolutionImageUrl('https://example.com/image.jpg'),
  'https://example.com/image.jpg',
  '非京东图片地址不得被改写'
);

task.status = 'collecting';
applyProgress(task, {
  stage: 'page-complete',
  pageNum: 6,
  totalPages: 14,
  completed: 600,
  total: 1393,
  loadedSkuTotal: 3412
});
assert.strictEqual(getProgressText(task), '6/14 页 · 600/1393 SPU');

const restored = normalizeTasks([{ ...task, status: 'collecting' }]);
assert.strictEqual(restored[0].status, 'queued',
  '软件重启后未完成任务必须回到排队中，不能永久卡在采集中');

const interruptedPublish = normalizeTask({
  ...task,
  status: 'complete',
  publishStatus: 'publishing',
  publishConfig: {
    modeName: '入仓打标',
    targetShopId: 'target-shop-1',
    targetWarehouseId: 'warehouse-1'
  }
});
assert.strictEqual(interruptedPublish.publishStatus, 'publish_failed',
  '软件重启后中断的发布必须变为可重试的发布失败状态');
assert.strictEqual(interruptedPublish.publishConfig.targetShopId, 'target-shop-1');
assert.strictEqual(getPublishStatusLabel(interruptedPublish), '发布失败');

const dom = new JSDOM(`<!doctype html><html><head></head><body>
  <div id="smEditShopModal">
    <div class="modal-body">
      <div class="form-group-modal"><input type="radio" name="smAutoSend" value="0" /></div>
    </div>
  </div>
  <div id="page-shopManage">
    <div class="page-header"><div class="ao-header-stats"></div></div>
    <div class="sm-filter-query-action"><button id="smQueryBtn">查询商品</button></div>
    <div class="sm-product-panel">
      <div class="sm-product-panel-header">
        <div class="sm-product-panel-title"><span><strong>商品列表</strong></span></div>
        <div class="sm-product-panel-summary"></div>
      </div>
      <div class="sm-product-table-wrapper"></div>
    </div>
  </div>
</body></html>`);
mountTaskUi(dom.window.document);
assert(dom.window.document.getElementById('smCreateTaskBtn'),
  '任务界面挂载后必须出现创建任务按钮');
assert(dom.window.document.getElementById('smTaskTableBody'),
  '任务界面挂载后必须出现任务表格');
assert(dom.window.document.getElementById('smTaskSelectAll'),
  '任务列表必须提供可发布任务全选框');
assert(dom.window.document.getElementById('smBatchPublishBtn'),
  '任务列表必须提供批量打标按钮');
assert.strictEqual(dom.window.document.getElementById('smBatchPublishBtn').textContent, '批量打标',
  '批量操作按钮名称必须保持简洁');
assert.strictEqual(dom.window.document.getElementById('smBatchDownBtn').textContent, '批量下标',
  '任务列表必须提供独立的批量下标入口');
assert(dom.window.document.querySelector('#smTasksPanel .sm-task-panel-note'),
  '串行采集说明必须放在任务列表下方');
assert(!dom.window.document.querySelector('#smTaskPanelActions > span'),
  '串行采集说明不得继续占用顶部操作区');
assert(dom.window.document.getElementById('smBatchPublishModal'),
  '批量发布必须提供逐店配置弹窗');
assert(dom.window.document.getElementById('smBatchPublishRows'),
  '批量发布弹窗必须提供逐店配置表格');
assert(dom.window.document.getElementById('smBatchPublishConfirm'),
  '批量发布弹窗必须提供确认入口');
assert(dom.window.document.getElementById('smBatchPublishTitle'),
  '批量发布弹窗标题必须能随打标或下标操作切换');
assert(dom.window.document.getElementById('smDefaultWarehouse'),
  '编辑店铺弹窗必须提供默认仓库下拉框');
assert.match(indexHtml, /id="smShopUsername"[\s\S]*id="smShopPassword"[\s\S]*id="smShopName"/,
  '编辑店铺基础信息必须按登录账号、登录密码、店铺名称的顺序排列');
assert(dom.window.document.getElementById('smAutomationEntry'),
  '快速打标页头必须提供全局自动打标状态和设置入口');
assert(!dom.window.document.getElementById('smAutomationNext'),
  '快速打标页头不应展示下次执行时间');
assert(dom.window.document.getElementById('smAutomationSettingsModal'),
  '全局自动打标必须提供开关和每日开始时间设置弹窗');
assert(dom.window.document.getElementById('smAutomationStartTime'),
  '全局自动打标设置必须提供每日开始时间');
assert(dom.window.document.getElementById('smAutoLabelConfig'),
  '启用店铺自动打标时必须提供店铺独立任务配置');
assert(dom.window.document.getElementById('smAutoFirstRunFrom'),
  '店铺自动打标配置必须提供首次采集起点');
assert(dom.window.document.getElementById('smAutoTargetShop'),
  '店铺自动打标配置必须提供目标商家端店铺');
assert(!dom.window.document.getElementById('smAutoTargetShop').closest('label')
  .classList.contains('sm-auto-config-field-wide'),
  '目标店铺下拉框不得无必要地横跨整个配置区');
assert.strictEqual(
  dom.window.document.querySelector('.sm-default-warehouse-group').nextElementSibling
    .querySelector('input[name="smAutoSend"]').value,
  '0',
  '默认仓库设置必须放在自动发送设置之前'
);
assert(dom.window.document.getElementById('smTaskStyles'),
  '任务界面挂载后必须加载独立样式');
assert(!dom.window.document.querySelector('.sm-product-panel-copy'),
  '页签旁不得重复显示“商品列表”标题和说明');
assert(dom.window.document.getElementById('smProductContext'),
  '查看任务结果时必须保留精简的店铺来源提示');

assert.match(taskUiSource, /getElementById\('smQueryBtn'\)[\s\S]*createButton\.id = 'smCreateTaskBtn'/,
  '创建任务按钮必须紧跟查询商品按钮');
assert.match(taskUiSource, /id="smGoodsTab"[\s\S]*id="smTasksTab"/,
  '快速打标结果区必须提供商品列表和任务列表页签');
assert.match(taskUiSource, /id="smTaskTableBody"/,
  '任务列表必须有独立表格');
assert.match(taskUiSource, /店铺名称[\s\S]*时间范围[\s\S]*任务配置[\s\S]*进度[\s\S]*操作/,
  '任务列表必须展示确认过的五类信息');
assert.match(indexHtml, /src="js\/shopGoodsTaskState\.js"[\s\S]*src="js\/renderer\.js"/,
  '任务状态模块必须先于页面逻辑加载');

assert.match(renderer, /async function runSmTaskQueue\(taskIds\)/,
  '必须提供任务队列执行入口');
assert.match(renderer, /const pendingTasks = tasks\.filter[\s\S]*t\.status === 'pending'[\s\S]*t\.status === 'stopped'[\s\S]*t\.status === 'error'[\s\S]*已停止和失败任务都允许从头重试/,
  '手动执行必须重新运行失败和已停止任务，同时跳过成功任务');
assert.match(renderer, /for \(const task of queue\) \{\s*await executeSmTask\(task\);\s*\}/,
  '多个店铺任务必须逐个串行执行');
assert.doesNotMatch(renderer, /Promise\.all\([^)]*executeSmTask/,
  '店铺任务不得并发执行');
assert.match(renderer, /async function publishSmLabelTasksSequentially\(configuredTasks\)/,
  '必须提供批量发布入口');
assert.match(renderer, /for \(const \{ task, targetMode \} of configuredTasks\) \{[\s\S]*enqueueLabelTasks\(/,
  '多个店铺的打标任务必须逐店串行创建并复用原有任务入口');
assert.doesNotMatch(renderer, /Promise\.all\([^)]*enqueueLabelTasks/,
  '多个店铺的打标任务不得并发创建');
assert.match(renderer, /mode\?\.config\?\.jdLabel && !mode\?\.config\?\.cancelJdLabel/,
  '批量发布只能选择实际执行入仓打标的快捷模式');
assert.match(renderer, /const isDownMode = mode =>[\s\S]*config\.cancelJdLabel[\s\S]*clearsStock[\s\S]*disableMasterData[\s\S]*disableShopProduct/,
  '批量下标必须按取消京配或清库停用配置识别快捷模式，不能依赖模式名称');
assert.match(renderer, /publishType === '下标'[\s\S]*availableModes\.filter\(isDownMode\)/,
  '批量下标只能展示实际执行下标步骤的快捷模式');
assert.match(renderer, /smBatchDownBtn\.addEventListener\('click', \(\) => openSmBatchPublishModal\('下标'\)\)/,
  '批量下标按钮必须打开下标发布流程');
assert.match(renderer, /task\.publishStatus = 'publish_failed'/,
  '单店发布失败后必须保留可重试状态');
assert.match(renderer, /task\.publishStatus = 'published'[\s\S]*smSelectedTaskIds\.delete\(task\.id\)/,
  '成功发布的店铺必须标记完成并防止被默认重复发布');
assert.match(renderer, /smSendShop\.value = findSmMatchingTargetShop\([\s\S]*sourceShopName,[\s\S]*sourceAccount\?\.vendorId[\s\S]*\)/,
  '单次发送必须优先按商品所属源店铺的商家ID自动匹配目标店铺');
assert.match(renderer, /缺少商家ID（vendorId），跳过上传/,
  '商品导入缺少vendorId时必须明确阻止上传');
assert.match(renderer, /smSendWarehouse\.value = findSmDefaultWarehouse\(sourceAccount, warehouseOptions\)/,
  '单次发送必须采用源店铺预设的默认仓库');
assert.doesNotMatch(indexHtml, /smSendInventoryCheck|是否查询库存打标/,
  '单次发送弹窗不得重复提供库存校验开关');
assert.match(renderer, /const inventoryCheckEnabled = Boolean\([\s\S]*targetMode\.config\?\.jdLabel[\s\S]*targetMode\.config\?\.inventoryCheckBeforeJdLabel[\s\S]*const addResult = addTask\(\)/,
  '单次发送必须只采用快捷模式中的库存校验配置');
const confirmSmSendSource = renderer.slice(renderer.indexOf('async function confirmSmSend()'),
  renderer.indexOf('// ========== 数据看板 =========='));
assert.doesNotMatch(confirmSmSendSource, /getUserData|targetDept|inventorySellerId/,
  '快速发送不得单独补取商家编号，必须交给公共创建入口');
assert.match(renderer, /merchantDeptPairs = Array\.isArray\(data\?\.deptPairs\) \? data\.deptPairs : \[\];/,
  '店铺和事业部身份必须来自同一份登录资料，缺失时不得沿用旧账号');
assert.match(preload, /queryShopStock:\s*\(params\) => ipcRenderer\.invoke\('query-shop-stock', params\)/,
  '渲染层必须通过受控IPC查询库存');
assert.match(main, /ipcMain\.handle\('query-shop-stock'[\s\S]*activeSellerId !== requestedSellerId/,
  '库存查询必须阻止使用其他商家账号的Cookie');
assert.match(renderer, /enable && task\.waitForInventoryBeforeLabel[\s\S]*waitForInventoryBeforeJdLabel\(task, skuLabel\)/,
  '库存门禁只能在京配打标生效前执行');
assert.match(renderer, /const LABEL_STOCK_READY_SETTLE_DELAY_MS = 60000/,
  '库存全部就绪后必须保留60秒同步缓冲时间');
assert.match(renderer, /result\?\.success && result\.ready[\s\S]*等待\$\{settleSeconds\}秒同步缓冲后开始京配打标[\s\S]*while \(settleElapsed < LABEL_STOCK_READY_SETTLE_DELAY_MS && !stopRequested\)[\s\S]*库存同步缓冲等待完成，开始京配打标[\s\S]*return true/,
  '库存门禁必须在就绪后等待60秒再放行京配打标，并允许停止任务中断等待');
assert.match(indexHtml, /id="inventoryCheckRow"[\s\S]*name="cfgInventoryCheck" value="1" disabled[\s\S]*校验（AB仓推荐）[\s\S]*name="cfgInventoryCheck" value="0" checked disabled[\s\S]*不校验[\s\S]*步骤延时/,
  '主界面必须在步骤延时前提供默认不校验的库存选项');
assert.match(renderer, /cfgJdLabel'[\s\S]*syncInventoryCheckAvailability\(true\)/,
  '库存校验选项必须跟随京配打标开关联动');
assert.match(renderer, /inventoryCheckBeforeJdLabel: \$\('#cfgJdLabel'\)\.checked && inventoryCheckSelected/,
  '未勾选京配打标时不得保存库存校验状态');
assert.match(indexHtml, /id="purchaseJdCheckRow"[\s\S]*name="cfgPurchaseJdCheck" value="remove" checked disabled[\s\S]*去除已打标[\s\S]*name="cfgPurchaseJdCheck" value="cancel" disabled[\s\S]*取消京配[\s\S]*name="cfgPurchaseJdCheck" value="none" disabled[\s\S]*不操作[\s\S]*id="inventoryCheckRow"/,
  '配置信息区域必须在库存校验前提供去除、取消和不操作三种采购京配策略');
assert.match(renderer, /cfgEnablePurchase'[\s\S]*syncPurchaseJdCheckAvailability\(\)/,
  '采购京配校验选项必须跟随启用采购入库开关联动');
assert.match(renderer, /purchaseJdLabelPolicy: \$\('#cfgEnablePurchase'\)\.checked \? purchaseJdLabelPolicy : 'none'/,
  '未启用采购入库时不得保存京配去除策略');
assert.match(renderer, /case 'enablePurchase':[\s\S]*resolvePurchaseJdLabelPolicy\(cfg\) === 'remove'[\s\S]*queryShopGoods\(\{ skus: executionSkus \}\)[\s\S]*filterPurchaseSkusByJdLabel[\s\S]*splitBatches\(purchaseSkus, BATCH_SIZE\)/,
  '创建采购单前必须按配置只查询一次京配状态并使用剔除后的SKU');
assert.match(renderer, /resolvePurchaseJdLabelPolicy\(cfg\) === 'cancel'[\s\S]*key: 'cancelJdLabelBeforePurchase'[\s\S]*key: 'enablePurchase'[\s\S]*key: 'jdLabel'/,
  '取消京配策略必须排在采购入库和重新打标之前');
assert.match(renderer, /case 'cancelJdLabelBeforePurchase':[\s\S]*cancelBeforePurchase[\s\S]*jdSuccessCount !== executionSkus\.length[\s\S]*已停止后续采购和重新打标/,
  '采购前取消京配未全部成功时必须阻止后续采购和重新打标');
assert.match(renderer, /for \(const task of pendingTasks\) \{[\s\S]*task\.hasLabelFailure = false;[\s\S]*task\.failedLabelSkus = \[\];[\s\S]*task\.status = 'running';/,
  '失败任务从头重试时必须清除上一次打标失败状态');
assert.match(renderer, /task\.executionSkus = Array\.isArray\(task\.skus\) \? \[\.\.\.task\.skus\] : \[\]/,
  '每次从头执行必须恢复完整SKU集合，避免沿用上一次剔除结果');
assert.match(renderer, /parseShopImportCounts[\s\S]*confirmPartialShopImport[\s\S]*excludeTaskSkus\(task, failedImportSkus\)[\s\S]*后续仅处理/,
  '店铺商品导入部分失败时必须确认并剔除失败SKU');
assert.match(renderer, /confirmPartialShopImport[\s\S]*SHOP_IMPORT_CONFIRM_TIMEOUT_MS[\s\S]*foundSkus\.length >= expectedSuccessCount[\s\S]*已停止后续任务，避免误处理SKU/,
  '异步导入结果未达到接口成功数时不得误删SKU或继续后续步骤');
assert.match(renderer, /waitForInventoryBeforeJdLabel[\s\S]*const inventorySkus = getTaskExecutionSkus\(task\)[\s\S]*skus: inventorySkus/,
  '库存门禁只能校验店铺商品导入成功后保留的SKU');
assert.match(main, /query-shop-goods'[\s\S]*\{ skus \}[\s\S]*params\.set\('shopId', ''\)/,
  '京配状态必须按商家和SKU查询，不能误用CSP店铺编号过滤成空结果');
assert.match(appStyles, /\.config-item input\[type="checkbox"\]:checked[\s\S]*stroke='%23fff'/,
  '配置区域选中的橙色复选框必须使用白色勾号');
assert.match(renderer, /taskConfig\.jdLabel && taskConfig\.inventoryCheckBeforeJdLabel[\s\S]*const resolvedInventorySellerId = waitForInventory\s*\? resolveLabelTaskInventorySellerId\(shopOpt\)\s*: '';/,
  '所有打标任务必须在公共创建入口按需关联目标商家身份');
assert.match(renderer, /waitForInventoryBeforeLabel: Boolean\(task\.waitForInventoryBeforeLabel\)[\s\S]*inventorySellerId: task\.inventorySellerId/,
  '库存门禁配置必须随任务持久化，软件重启后仍能恢复');
assert.match(renderer, /const logisticsTaskNo =[^\n]*WLSX\\d\+[\s\S]*resMsg\.includes\('导入成功'\)[\s\S]*Boolean\(logisticsTaskNo\)/,
  '物流属性上传必须同时确认导入成功并取得WLSX任务编号');
assert.match(renderer, /物流属性接口即使被限频[\s\S]*attempt \+ 1 < maxRetries[\s\S]*setTimeout\(resolve, 60000\)[\s\S]*throw new Error\(`\$\{label\}失败/,
  '物流属性未取得任务编号时必须每分钟重试，耗尽后阻止后续步骤');
assert.match(renderer, /sourceAccountMap\.get\(String\(task\.accountId\)\)[\s\S]*task\.publishConfig\?\.targetWarehouseId/,
  '批量发布必须按每条采集任务的源店铺采用默认仓库');
assert.match(renderer, /saveShopAccount\(\{[\s\S]*defaultWarehouseId[\s\S]*\}\)/,
  '编辑店铺保存时必须提交默认仓库');
assert.match(renderer, /async function saveSmAutomationSettings\(\)[\s\S]*saveAutoLabelSettings\(settings\)/,
  '全局自动打标开关和每日开始时间必须真实保存');
assert.match(renderer, /saveShopAccount\(\{[\s\S]*autoLabelConfig[\s\S]*\}\)/,
  '编辑店铺保存时必须提交独立的自动打标配置');
assert.doesNotMatch(renderer, /当前预览版不会自动执行/,
  '真实自动流程接通后不得继续显示预览提示');
assert.match(renderer, /async function runSmAutomaticLabelBatch\(runDate, options = \{\}\)/,
  '必须提供自动打标批次编排入口');
assert.match(renderer, /createSmAutomaticCollectionTasks[\s\S]*runSmTaskQueue\(queuedIds\)[\s\S]*publishSmAutomaticTasks[\s\S]*requestSmAutomaticExecution/,
  '自动批次必须先完成全部采集，再逐店创建任务，最后统一执行');
assert.match(renderer, /setInterval\(checkSmAutomationSchedule, SM_AUTOMATION_CHECK_INTERVAL_MS\)/,
  '自动打标必须按固定间隔检查每日触发条件');
assert.match(renderer, /!smAutomationSettings\.liveConfirmed/,
  '历史预览开关升级后必须由用户重新保存确认，不能直接执行真实任务');
assert.match(renderer, /task\.publishStatus = 'skipped'[\s\S]*saveSmAutomaticAccountCursor/,
  '零商品店铺不得创建打标任务，但必须推进成功采集游标');
assert.match(renderer, /await confirmEnqueuedLabelTasksPersisted\(result\);[\s\S]*task\.publishStatus = 'published'/,
  '打标任务安全保存完成后才能标记为已发布');
assert.match(renderer, /async function reconcileSmPersistedLabelTaskSources\(\)[\s\S]*sourceTask\.publishStatus = 'published'/,
  '启动时必须对账已落盘的打标任务，避免异常退出后重复发布');
assert.match(renderer, /executionWasStopped[\s\S]*lastRunStatus: 'paused'/,
  '用户主动停止后必须暂停自动批次，不能被定时检查立即重启');
assert.match(renderer, /data-preview-src="\$\{escapeHtml\(previewImageUrl\)\}"/,
  '商品悬浮预览必须使用独立的高清图片地址');
assert.match(renderer, /mouseenter[\s\S]*!zoom\.getAttribute\('src'\)[\s\S]*zoom\.dataset\.previewSrc/,
  '高清预览图必须在悬停时才加载，不能随商品列表批量请求');
assert.match(renderer, /zoom\.addEventListener\('error'[\s\S]*zoom\.dataset\.fallbackSrc/,
  '高清图片加载失败时必须回退原缩略图');
assert.match(renderer, /smActiveTaskId[\s\S]*api\.applyProgress\(task, progress\)/,
  '分页进度必须写入当前任务');
assert.match(renderer, /data-task-action="view"/,
  '采集完成任务必须提供查看商品操作');
assert.match(renderer, /data-task-action="retry"/,
  '采集失败任务必须提供重试操作');
assert.match(renderer, /smTaskResultCache\.set\(task\.id, \{ rawGoods, filteredGoods \}\)/,
  '每条任务的商品结果必须独立缓存');
assert.match(taskStyles, /\.sm-task-status\.is-collecting/,
  '采集中状态必须有明确视觉样式');
assert.match(taskStyles, /\.sm-tasks-panel\[hidden\]/,
  '商品列表和任务列表切换时不得同时占用页面空间');
assert.match(taskStyles, /\.sm-task-table:has\(\.sm-task-empty-row\)\s*\{[\s\S]*height:\s*100%/,
  '任务空状态必须填满列表剩余区域，不能与下方留白分成两块');
assert.match(taskStyles, /\.sm-task-panel-note\s*\{[\s\S]*text-align:\s*right/,
  '串行采集说明必须显示在任务列表底部');
assert.match(taskStyles, /\.modal-overlay\.workspace-centered\s*\{[\s\S]*padding-left:\s*130px/,
  '业务弹窗必须使用统一规则排除左侧栏后按右侧工作区居中');
for (const modalId of [
  'modeModal',
  'saveModal',
  'wmsConfirmModal',
  'stopTaskModal',
  'smShopModal',
  'smEditShopModal',
  'smSendModal',
  'deleteTaskModal'
]) {
  assert.match(indexHtml, new RegExp(`class="modal-overlay workspace-centered" id="${modalId}"`),
    `${modalId} 必须按右侧工作区居中`);
}
assert.strictEqual(
  (taskUiSource.match(/className = 'modal-overlay workspace-centered'/g) || []).length,
  2,
  '自动打标设置和批量发布弹窗必须按右侧工作区居中'
);
assert.match(taskStyles, /\.sm-product-table:has\(\.sm-empty-row\)[\s\S]*height:\s*100%/,
  '商品空状态必须填满列表剩余区域，不能与下方留白分成两块');
assert.doesNotMatch(renderer, /class="sm-empty-icon"/,
  '商品空状态应保持纯净，不显示孤立的装饰图标');
assert.doesNotMatch(indexHtml, /id="smQueryProgress"/,
  '查询进度不得再使用商品列表上方的独立进度条');
assert.match(renderer, /smInlineQueryState[\s\S]*商品会按批次直接显示在列表中/,
  '查询状态必须直接显示在商品列表内部');
assert.doesNotMatch(renderer, /smQueryProgressFill/,
  '渲染进程不得再依赖晃眼的进度条动画');
assert.match(taskStyles, /#smEditShopModal \.modal-sm\s*\{[\s\S]*width:\s*min\(520px/,
  '店铺编辑弹窗必须采用统一的中等宽度');
assert.doesNotMatch(taskStyles, /#smEditShopModal\.has-auto-label-config \.modal-sm/,
  '开启自动打标时不得突然改变店铺编辑弹窗宽度');
assert(taskStyles.includes('#page-shopManage .ao-header-stats'),
  '自动打标状态必须与右侧今日处理统计使用同一居中对齐容器');
assert.match(renderer, /mode-edit-btn[\s\S]*applyConfig\(mode\.config\)[\s\S]*setModeEditingState\(mode\.name\)/,
  '模式管理必须提供编辑入口，并把原模式配置载入主界面');
assert.match(renderer, /editingModeName \? '保存修改' : '保存模式'/,
  '编辑模式时保存按钮必须明确显示为保存修改');
assert.match(renderer, /nameInput\.readOnly = false;[\s\S]{0,100}editingModeName[\s\S]{0,80}nameInput\.select\(\)/,
  '编辑模式时必须允许直接修改并选中原名称');
assert.match(renderer, /saveMode\(\{ name, previousName, config \}\)/,
  '重命名模式时必须把原名称交给主进程原子更新');
assert.match(main, /autoLabelConfig:\s*\{ \.\.\.account\.autoLabelConfig, modeName: name \}/,
  '模式重命名后必须同步更新店铺自动打标配置引用');
assert.match(main, /publishConfig:\s*\{ \.\.\.task\.publishConfig, modeName: name \}/,
  '模式重命名后必须同步更新快速打标任务引用');
assert.match(main, /task\?\.modeName === previousName \? \{ \.\.\.task, modeName: name \}/,
  '模式重命名后必须同步更新打标任务引用');
assert.match(indexHtml, /id="modeSortHint">按住左侧拖动手柄可调整模式顺序/,
  '模式管理必须明确提示支持拖动排序');
assert.match(renderer, /function getModeDragAfterElement\(container, pointerY\)[\s\S]*\.mode-list-item:not\(\.is-dragging\)/,
  '模式管理必须根据拖动位置计算新的插入顺序');
assert.match(renderer, /mode-drag-handle[\s\S]*addEventListener\('pointerdown'[\s\S]*addEventListener\('pointermove'[\s\S]*addEventListener\('pointerup'/,
  '模式管理必须通过指针跟随的拖动手柄平滑排序');
assert.match(renderer, /function activateModePointerDrag\(state\)[\s\S]*mode-list-placeholder[\s\S]*function updateModePointerDrag/,
  '拖动排序必须使用占位元素，避免原生拖影与列表闪烁');
assert.match(renderer, /function persistRenderedModeOrder\(\)[\s\S]*saveModeOrder\(nextOrder\)/,
  '拖动完成后必须持久化新的模式顺序');
assert.match(main, /ipcMain\.handle\('save-mode-order'[\s\S]*requestedNames[\s\S]*data\.modes = orderedModes/,
  '主进程必须校验并持久化完整的模式排序');
assert.match(appStyles, /\.mode-list-actions \.mode-action-btn\s*\{[\s\S]{0,180}width:\s*54px;[\s\S]{0,120}height:\s*30px;/,
  '模式编辑和删除按钮必须使用一致的固定尺寸');
assert.match(appStyles, /\.mode-list-item\.is-dragging\s*\{[\s\S]*position:\s*fixed;[\s\S]*will-change:\s*transform;/,
  '拖动项必须作为浮层通过 transform 跟随指针');
assert.match(renderer, /purchaseQty\.value = config\.purchaseQty[\s\S]*setWmsAutoAcceptanceEnabled\(config\.autoAccept !== false, \{ promptLogin: true \}\)/,
  '应用模式时必须通过统一状态入口恢复采购数量和自动验收配置');
assert.match(renderer, /function renderWmsAutoAcceptanceState\(\)[\s\S]*autoAcceptCheckbox\.checked = wmsAutoMode[\s\S]*关闭自动验收[\s\S]*wms-btn-auto-active/,
  '自动验收运行状态必须同时渲染到打标页复选框和仓库端按钮');
assert.match(renderer, /wmsAutoBtn\.addEventListener\('click',[\s\S]*setWmsAutoAcceptanceEnabled\(!wmsAutoMode\)[\s\S]*autoAcceptCheckbox\.addEventListener\('change',[\s\S]*setWmsAutoAcceptanceEnabled\(autoAcceptCheckbox\.checked, \{ promptLogin: true \}\)/,
  '两个自动验收入口必须复用同一状态切换函数');
assert.match(renderer, /function updateWmsLoginStatus\(loggedIn,[\s\S]*if \(!loggedIn\) setWmsAutoAcceptanceEnabled\(false\)/,
  'WMS 登录失效后必须关闭自动验收并同步两个入口');
assert.match(renderer, /上架储位号为空，已自动停止[\s\S]*setWmsAutoAcceptanceEnabled\(false\)/,
  '自动验收异常停止时也必须同步两个入口');

[
  'getShopGoodsTasks',
  'saveShopGoodsTasks',
  'getLabelTasks',
  'saveLabelTasks',
  'saveShopGoodsTaskResult',
  'getShopGoodsTaskResult',
  'deleteShopGoodsTaskResult',
  'getAutoLabelSettings',
  'saveAutoLabelSettings',
  'saveAutoLabelRuntime',
  'saveShopAutoLabelRuntime'
].forEach(apiName => assert.match(preload, new RegExp(apiName + ':'),
  '预加载层必须暴露 ' + apiName));
assert.match(main, /SHOP_GOODS_TASK_RESULT_PREFIX = 'YCH-SM-TASK-V1:'/,
  '任务商品结果必须使用独立的加密文件格式');
assert.match(main, /safeStorage\.encryptString\(json\)/,
  '任务商品结果不得明文落盘');
assert.match(main, /ipcMain\.handle\('save-shop-goods-tasks'/,
  '主进程必须持久化任务元数据');
assert.match(main, /publishType: publishConfig\.publishType === '下标' \? '下标' : '打标'/,
  '主进程必须保留下标任务类型，重启或更新后不得退回打标显示');
assert.match(main, /publishStatus:[\s\S]*publishConfig:[\s\S]*publishedTaskCount:/,
  '主进程必须持久化逐店发布状态和目标配置');
assert.match(main, /const defaultWarehouseId =[\s\S]*defaultWarehouseId[\s\S]*\};/,
  '主进程必须持久化店铺默认仓库且兼容旧记录');
assert.match(main, /ipcMain\.handle\('save-auto-label-settings'[\s\S]*storeSet\('autoLabelSettings'/,
  '主进程必须持久化全局自动打标设置');
assert.match(main, /ipcMain\.handle\('save-auto-label-runtime'/,
  '主进程必须独立保存自动批次运行状态');
assert.match(main, /ipcMain\.handle\('save-shop-auto-label-runtime'/,
  '主进程必须保存每个店铺的增量采集游标');
assert.match(main, /ipcMain\.handle\('save-label-tasks'/,
  '主进程必须持久化待执行的打标任务');
assert.match(main, /const autoLabelConfig =[\s\S]*autoLabelConfig[\s\S]*\};/,
  '主进程必须持久化每个店铺的自动打标配置且兼容旧记录');

const purchaseFilterSource = renderer.slice(
  renderer.indexOf('function filterPurchaseSkusByJdLabel('),
  renderer.indexOf('function resolveLabelTaskInventorySellerId(')
);
const purchaseFilterScope = {};
vm.runInNewContext(purchaseFilterSource, purchaseFilterScope);
const purchaseFilterResult = purchaseFilterScope.filterPurchaseSkusByJdLabel(
  ['already-master', 'not-labeled', 'missing-row', 'missing-fields'],
  {
    'already-master': { raw: { jdDeliver: '1', shopJdDeliver: 0 } },
    'not-labeled': { raw: { jdDeliver: '0', shopJdDeliver: 0 } },
    'missing-fields': { raw: { status: 1 } }
  }
);
assert.deepStrictEqual([...purchaseFilterResult.removed], ['already-master'],
  'jdDeliver为1时必须从采购单剔除');
assert.deepStrictEqual([...purchaseFilterResult.keep], ['not-labeled', 'missing-row', 'missing-fields'],
  '明确未打标、尚未进入云仓或缺少状态的SKU都必须保留用于创建采购单');
assert.deepStrictEqual([...purchaseFilterResult.unresolved], ['missing-row', 'missing-fields'],
  '未返回商品或京配字段时应留下诊断记录，但不得误删新SKU');

const importGuardSource = renderer.slice(
  renderer.indexOf('const SHOP_IMPORT_CONFIRM_INTERVAL_MS'),
  renderer.indexOf('async function waitForInventoryBeforeJdLabel(')
);
const importQueryResponses = [
  { success: true, results: { a: { raw: { id: 1 } } } },
  { success: true, results: { a: { raw: { id: 1 } }, b: { raw: { id: 2 } } } }
];
const importGuardScope = {
  stopRequested: false,
  addLog() {},
  sleep: async () => {},
  window: {
    electronAPI: {
      queryShopGoods: async () => importQueryResponses.shift()
    }
  }
};
vm.runInNewContext(importGuardSource, importGuardScope);
const parsedImportCounts = importGuardScope.parseShopImportCounts({
  data: { msg: '导入成功，成功2条，失败1条，将进入后台任务处理阶段' }
});
assert.deepStrictEqual(
  { successCount: parsedImportCounts.successCount, failCount: parsedImportCounts.failCount },
  { successCount: 2, failCount: 1 },
  '必须从店铺商品导入响应中准确解析成功和失败数量'
);

async function testPartialShopImportExclusion() {
  const failedSkus = await importGuardScope.confirmPartialShopImport(
    {}, ['a', 'b', 'c'], parsedImportCounts.successCount, '3个SKU'
  );
  assert.deepStrictEqual([...failedSkus], ['c'], '异步结果收齐后必须识别未进入店铺商品列表的SKU');
  const task = { skus: ['a', 'b', 'c'], executionSkus: ['a', 'b', 'c'], failedLabelSkus: [] };
  importGuardScope.excludeTaskSkus(task, failedSkus);
  assert.deepStrictEqual([...task.executionSkus], ['a', 'b'], '失败SKU不得进入后续任务');
  assert.deepStrictEqual([...task.failedLabelSkus], ['c'], '失败SKU必须保留用于结果提示');
  assert.strictEqual(task.hasLabelFailure, true, '部分导入失败必须使任务最终显示部分成功');
}

async function testUnifiedInventoryTaskCreation() {
  const targetShop = {
    value: 'CSP0020000000002', label: '目标店铺（225737397）', spShopNo: '225737397',
    deptId: '202', deptNo: 'CBU202', deptName: '目标事业部', sellerId: ''
  };
  const checkedConfig = { jdLabel: true, inventoryCheckBeforeJdLabel: true, enablePurchase: true };
  const sendFields = {
    '#smSendMode': { value: '入仓打标（AB仓）' },
    '#smSendShop': { value: targetShop.value },
    '#smSendWarehouse': { value: '800014550' }
  };
  const messages = [];
  const scope = {
    allShopOptions: [targetShop], shopOptions: [targetShop],
    merchantDeptPairs: [
      { id: '101', deptNo: 'CBU101', sellerId: 'wrong-seller' },
      { id: 202, deptNo: 'CBU202', sellerId: '20000022217' }
    ],
    tasks: [], taskIdCounter: 0, BATCH_SIZE: 500,
    currentConfig: checkedConfig,
    skuInput: { value: '1001，1002' },
    shopSelect: { value: targetShop.value }, shopSearchInput: { value: '' },
    warehouseSelect: { value: '800014550' },
    modeSelect: { value: '入仓打标（AB仓）', classList: { toggle() {} } },
    importedFileName: '',
    getCurrentConfig: () => scope.currentConfig,
    renderTaskTable() {}, persistLabelTasks: () => Promise.resolve({ success: true }),
    showToast: message => messages.push(message), addLog() {},
    smSendType: '打标', getSelectedSmSkus: () => ['1001', '1002'], requireTier: () => true,
    $: selector => sendFields[selector],
    applyConfig: config => { scope.currentConfig = config; },
    window: { electronAPI: {
      getModes: async () => [{ name: '入仓打标（AB仓）', config: checkedConfig }],
      getUserData: async () => { throw new Error('快速入口不得独立读取商家身份'); },
      queryShopStock: async () => { throw new Error('创建任务不得提前查询库存'); },
      updateSmStats: async () => {}
    } },
    updateSmDashboard: async () => {}, closeSmSendModal() {}, addSmLog() {},
    document: { querySelector: () => ({ click() {} }) }
  };
  const enqueueSource = renderer.slice(renderer.indexOf('function resolveLabelTaskInventorySellerId('),
    renderer.indexOf('function toPersistedLabelTask('));
  const addSource = renderer.slice(renderer.indexOf('function addTask()'),
    renderer.indexOf('// ========== 物流属性持久化 =========='));
  vm.runInNewContext(`${enqueueSource}\n${addSource}\n${confirmSmSendSource}`, scope);

  assert.strictEqual(scope.addTask().success, true, '手动添加应从事业部补齐缺失的店铺sellerId');
  const manualTask = scope.tasks[0];
  await scope.confirmSmSend();
  assert.strictEqual(scope.tasks.length, 2, '快速发送必须通过同一公共入口成功创建任务');
  const fastTask = scope.tasks[1];
  for (const task of [manualTask, fastTask]) {
    assert.strictEqual(task.inventorySellerId, '20000022217', '不得使用vendorId或首个其他事业部的sellerId');
    assert.strictEqual(task.waitForInventoryBeforeLabel, true);
    assert.strictEqual(task.shopDeptId, '202');
    assert.strictEqual(task.warehouseId, '800014550');
  }
  const batchInput = {
    skus: ['1001'], shopId: targetShop.value, warehouseId: '800014550', config: checkedConfig
  };
  assert.strictEqual(scope.enqueueLabelTasks({ ...batchInput, autoCreated: true }).success, true,
    '批量/自动发布同样必须在公共入口补齐sellerId');
  assert.strictEqual(scope.tasks[2].inventorySellerId, manualTask.inventorySellerId);

  targetShop.deptNo = 'CBU101';
  assert.strictEqual(scope.resolveLabelTaskInventorySellerId(targetShop), '20000022217',
    '关联优先采用准确的事业部ID，不能被其他编号匹配覆盖');
  targetShop.deptNo = 'CBU202';
  scope.merchantDeptPairs = [{ deptNo: 'CBU202', sellerId: '20000022217' }];
  assert.strictEqual(scope.resolveLabelTaskInventorySellerId(targetShop), '20000022217',
    '应兼容通过事业部编码匹配登录资料');
  scope.merchantDeptPairs = [{ id: '101', deptNo: 'CBU101', sellerId: 'wrong-seller' }];
  const countBeforeFailure = scope.tasks.length;
  assert.strictEqual(scope.enqueueLabelTasks(batchInput).success, false,
    '确实缺少目标商家身份时必须阻止创建，不得借用其他事业部的编号');
  assert.strictEqual(scope.tasks.length, countBeforeFailure);
  targetShop.sellerId = '20000022217';
  assert.strictEqual(scope.enqueueLabelTasks(batchInput).success, true,
    '店铺自身已有sellerId时仍应兼容');
  targetShop.sellerId = '';

  sendFields['#smSendShop'].value = '';
  const countBeforeEmptyTarget = scope.tasks.length;
  await scope.confirmSmSend();
  assert.strictEqual(scope.tasks.length, countBeforeEmptyTarget,
    '快速弹窗未选目标时不得误用手动页面残留的店铺');
  assert.strictEqual(messages.at(-1), '查询库存打标必须选择目标店铺');

  scope.resolveLabelTaskInventorySellerId = () => { throw new Error('未开启库存校验不得提取编号'); };
  for (const config of [
    { ...checkedConfig, inventoryCheckBeforeJdLabel: false },
    { jdLabel: false, cancelJdLabel: true, inventoryCheckBeforeJdLabel: true }
  ]) {
    const result = scope.enqueueLabelTasks({ ...batchInput, config });
    assert.strictEqual(result.success, true, '不校验/取消京配不得受缺失商家编号影响');
    assert.strictEqual(scope.tasks.at(-1).inventorySellerId, '');
    assert.strictEqual(scope.tasks.at(-1).waitForInventoryBeforeLabel, false);
  }
}

Promise.all([testPartialShopImportExclusion(), testUnifiedInventoryTaskCreation()]).then(() => {
  console.log('店铺商品任务队列与统一库存身份创建测试通过');
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
