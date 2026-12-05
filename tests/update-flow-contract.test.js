const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const login = fs.readFileSync(path.join(root, 'src', 'login.html'), 'utf8');
const updateState = fs.readFileSync(path.join(root, 'src', 'js', 'updateDownloadState.js'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'src', 'js', 'renderer.js'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
const rules = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
const hotBuild = fs.readFileSync(path.join(root, 'scripts', 'make-hot-update.js'), 'utf8');
const hotLoginBuild = fs.readFileSync(path.join(root, 'scripts', 'hot-update-login.js'), 'utf8');
const artifactVerifier = fs.readFileSync(path.join(root, 'scripts', 'verify-release-artifacts.js'), 'utf8');
const onlineVerifier = fs.readFileSync(path.join(root, 'scripts', 'verify-online-release.js'), 'utf8');
const releaseSmokePowerShell = fs.readFileSync(path.join(root, 'scripts', 'release-smoke.ps1'), 'utf8');
const installerInclude = fs.readFileSync(path.join(root, 'build', 'installer.nsh'), 'utf8');
const releaseBaselines = JSON.parse(fs.readFileSync(path.join(root, 'release-baselines.json'), 'utf8'));

assert.match(main, /autoUpdater\.autoDownload\s*=\s*false/);
assert.match(main, /autoUpdater\.autoInstallOnAppQuit\s*=\s*false/);
assert.match(main, /autoUpdater\.disableDifferentialDownload\s*=\s*false/);
assert.match(main, /autoUpdater\.disableWebInstaller\s*=\s*true/);
assert.match(main, /await autoUpdater\.downloadUpdate\(\)/);
assert.match(main, /差分更新下载失败，立即切换完整包续传/);
assert.match(main, /createUpdateDownloadState/);
assert.match(main, /autoUpdater\.logger\s*=\s*\{/);
assert.match(main, /autoUpdaterDownloadState\.inspectUpdaterLog/);
assert.match(main, /autoUpdaterDownloadState\.handleProgress/);
assert.match(main, /inspectDifferentialBase/);
assert.match(main, /hasUsableDifferentialBase/);
assert.match(main, /本机缺少 installer\.exe，跳过差分下载/);
assert.match(updateState, /function repairDifferentialBaseFromPendingUpdateSync/,
  '当前完整版本必须能通过 src 热修订在下一次完整更新前修复差分基础缓存');
assert.match(updateState, /currentVersion = getRuntimeAppVersion\(\)/,
  '旧主进程只传 cacheDir 时也必须能识别当前应用版本并执行缓存修复');
assert.match(main, /mode:\s*normalizedProgress\.mode/);
assert.match(main, /mode:\s*'完整更新'/);
assert.match(main, /Range:\s*`bytes=\$\{resumeOffset\}-`/);
assert.match(main, /registerDownloadedUpdate\(\{[\s\S]*action: 'autoUpdater'[\s\S]*context: activeUpdateContext/,
  '差分包下载完成后必须进入统一的待安装策略');
assert.match(main, /registerDownloadedUpdate\(\{[\s\S]*action: 'localPath'[\s\S]*installerPath: savePath[\s\S]*context/,
  '完整包下载完成后必须进入统一的待安装策略');
assert.match(main, /context === 'runtime'[\s\S]*'show-update-install'[\s\S]*if \(notifiedWindow\) return true;[\s\S]*scheduleAutomaticInstall/,
  '运行中更新必须提示用户，启动更新仍可自动安装');
assert.match(login, /updateInstallNo[\s\S]*deferUpdateInstall\(\)/,
  '停留在登录页时，运行中更新的稍后安装按钮也必须记录延后状态');
assert.match(main, /runtimeUpdatePolicy\.shouldDownload\(updateInfo\.version\)/,
  '差分更新必须跳过已选择稍后安装的同版本');
assert.match(main, /runtimeUpdatePolicy\.shouldDownload\(fullMetadata\.version\)/,
  '完整更新必须跳过已选择稍后安装的同版本');
assert.match(main, /ipcMain\.on\('defer-update-install'[\s\S]*runtimeUpdatePolicy\.defer\(\)/,
  '稍后安装必须通知主进程并记录本次运行状态');
assert.match(preload, /deferUpdateInstall:\s*\(\) => ipcRenderer\.send\('defer-update-install'\)/,
  '渲染层必须通过受控IPC选择稍后安装');
assert.match(renderer, /updateInstallNo[\s\S]*deferUpdateInstall\(\)/,
  '主界面的稍后安装按钮必须真实通知主进程');
assert.match(main, /launchInstallerBeforeApplicationExit\(\{\s*installerPath\s*\}\)/,
  '完整安装包必须在主程序仍可报告启动错误时创建安装进程');
assert.doesNotMatch(main, /shell\.openPath\((?:installerPath|global\._pendingUpdateInstaller)\)/,
  '完整安装包必须使用可监听启动结果的进程 API');
const localInstallBlock = main.match(/if \(action === 'localPath'\) \{([\s\S]*?)\n\s*\}/);
assert(localInstallBlock, '缺少完整安装包安装流程');
assert(localInstallBlock[1].indexOf('releaseCurrentSubscriptionSession')
  < localInstallBlock[1].indexOf('launchInstallerBeforeApplicationExit'),
  '启动安装器前必须先释放当前在线名额');
assert(localInstallBlock[1].indexOf('launchInstallerBeforeApplicationExit')
  < localInstallBlock[1].indexOf('app.quit()'),
  '必须确认安装器进程已创建后再退出主程序');
assert.match(main, /if \(automaticInstallScheduled\) return;/,
  '安装已经开始调度时，窗口关闭事件不得干扰安装动作');
assert.doesNotMatch(main, /if \(pendingUpdateAction\) return;/,
  '选择稍后安装后仍必须允许用户正常发起退出');
assert.match(main, /ipcMain\.on\('confirm-close'[\s\S]*runtimeUpdatePolicy\.getPending\(\)[\s\S]*installPendingUpdateAndQuit/,
  '用户退出时必须自动安装已下载并选择稍后的版本');
assert.match(installerInclude, /!macro customInit/);
assert.match(installerInclude, /nsProcess::FindProcess/);
assert.match(installerInclude, /Sleep 200/);
assert.match(installerInclude, /\$R8 >= 50/,
  '完整安装包必须为旧客户端退出预留有界等待时间');
assert.doesNotMatch(main, /60000[\s\S]{0,200}checkForFullUpdate/);

const startupBlock = main.match(/loginWindow\.webContents\.once\('did-finish-load'[\s\S]*?startPeriodicUpdateChecks\(\);/);
assert(startupBlock, '缺少启动更新检查流程');
assert(startupBlock[0].indexOf("sendUpdateProgress('checking'") < startupBlock[0].indexOf('loginWindow.show()'), '显示窗口前必须先切换为检查更新状态');
assert(startupBlock[0].indexOf('checkAndApplyAutomaticUpdate') < startupBlock[0].indexOf("sendUpdateProgress('none'"), '登录表单只能在完整更新检查结束后显示');

assert.match(login, /class="update-changelog"/);
assert.match(login, /document\.body\.classList\.add\('update-mode'\)/);
assert.match(login, /body\.update-mode \.update-bar-wrap[\s\S]{0,220}flex:\s*0 0 8px/,
  '独立更新页的进度条必须保持为固定高度横线，不能被纵向 flex 拉伸');
assert.match(login, /body\.update-mode \.update-overlay[\s\S]{0,320}justify-content:\s*flex-start/,
  '独立更新页内容必须从上方开始布局，避免标题上方出现大面积空白');
assert.match(login, /body\.update-mode \.update-changelog:not\(:empty\)[\s\S]{0,180}min-height:\s*0[\s\S]{0,100}height:\s*auto[\s\S]{0,100}max-height:\s*180px/,
  '更新说明区域必须按内容自适应高度，避免短说明下方出现大块空白');
assert.match(login, /data\.bytesPerSecond/);
assert.match(login, /data\.etaSeconds/);
assert.match(login, /if \(data\.mode\) details\.push\(data\.mode\)/);
assert.match(login,
  /data\.stage === 'downloading'[\s\S]{0,700}data\.mode[\s\S]{0,300}data\.bytesPerSecond[\s\S]{0,300}data\.etaSeconds/,
  '热更新登录界面必须显示更新模式、下载速度和预计完成时间');
assert.match(main,
  /let receivedSize = 0;[\s\S]{0,700}const bytesPerSecond = Math\.round\(receivedSize \/ elapsedSeconds\);[\s\S]{0,300}mode:\s*'热更新'[\s\S]{0,300}etaSeconds:/,
  '热更新下载通道必须计算并传递速度与预计完成时间');
assert.match(renderer, /data\.message[\s\S]{0,180}正在下载 v/,
  '运行中更新窗口必须显示差分回退提示');
assert.match(renderer, /if \(data\.mode\) details\.push\(data\.mode\)/,
  '运行中更新窗口必须显示差分或完整更新模式');
assert.match(rules, /latest\.yml/);
assert.match(rules, /\.blockmap/);
assert.match(rules, /跨版本/);
assert.match(rules, /十几个版本/);
assert.match(rules, /multipart\/byteranges/);
assert.match(rules, /release-baselines\.json/);
assert.match(rules, /显式参数只用于故障诊断/);
assert.match(rules, /所有三段正式版本号 `X\.Y\.Z` 都必须发布完整安装包/);
assert.match(rules, /旧用户启动时必须先升级到该完整版本并重启/);
assert.match(rules, /1\.0\.66 旧客户端兼容桥接/);
assert.match(rules, /update-1\.0\.66\.3\.zip/);
assert.match(rules, /13,791 字节/);
assert.match(rules, /完整包兜底固定返回 v1\.0\.68/);
assert.match(rules, /Restart-Service -Name "YchelperServer" -Force/);
assert.match(rules, /powershell -NoProfile -EncodedCommand/);
assert.match(hotBuild, /三段正式版本必须发布完整安装包/);
assert.match(hotBuild, /必须基于当前完整版本/);
assert.match(hotBuild, /buildHotUpdateLogin/,
  '热更新打包必须按完整基线重新生成登录页');
assert.match(hotLoginBuild, /asar\.statFile/,
  '登录页热更新长度必须读取 ASAR 基线元数据，禁止手写猜测');
assert.match(hotLoginBuild, /baselinePackage\.version !== sourcePackage\.version/,
  '热更新不得误用其他完整版本的 ASAR 文件长度');
assert.match(hotLoginBuild, /renderedBuffer\.length > baseline\.size/,
  '登录页超过 ASAR 基线时必须阻止热更新并改发完整版本');
assert.match(artifactVerifier, /release-baselines\.json/);
assert.match(artifactVerifier, /基线清单未登记目标版本/);
assert.match(onlineVerifier, /function isValidChineseChangelog/);
assert.match(onlineVerifier, /release-baselines\.json/);
assert.match(onlineVerifier, /基线清单未登记目标版本/);
assert(releaseBaselines.versions.includes('1.0.66'));
assert(releaseBaselines.versions.includes('1.0.93'));
assert(!releaseBaselines.versions.includes('1.0.74'));
assert(!releaseBaselines.versions.includes('1.0.63'));
assert.strictEqual(new Set(releaseBaselines.versions).size, releaseBaselines.versions.length);
assert.deepStrictEqual(
  releaseBaselines.versions,
  [...releaseBaselines.versions].sort((left, right) => {
    const leftParts = left.split('.').map(Number);
    const rightParts = right.split('.').map(Number);
    const length = Math.max(leftParts.length, rightParts.length);
    for (let index = 0; index < length; index += 1) {
      const difference = (leftParts[index] || 0) - (rightParts[index] || 0);
      if (difference !== 0) return difference;
    }
    return 0;
  })
);
assert.match(onlineVerifier, /bootstrapData\.version !== '1\.0\.66\.3'/);
assert.match(onlineVerifier, /legacy-full-installer-fallback-v3/);
assert.match(onlineVerifier, /Buffer\.byteLength\(bootstrapLogin, 'utf8'\) !== 13791/);
assert.match(onlineVerifier, /confirmUpdateInstallByPath\(\)/);
assert.match(onlineVerifier, /bridgeVersion !== '1\.0\.66'/);
assert.match(onlineVerifier, /legacy-bridge-repeat=/);
assert.match(onlineVerifier, /repeatedBridgeVersion !== '1\.0\.66'/);
assert.match(onlineVerifier, /cached-legacy-check/);
assert.match(onlineVerifier, /cached-legacy-download/);
assert.match(onlineVerifier, /cached-legacy-full-check/);
assert.match(onlineVerifier, /data\.version !== '1\.0\.68'/);
assert.match(onlineVerifier, /data\.bridge !== true/);
assert.match(onlineVerifier, /verification-session=/,
  'v1.0.83 发布验收必须使用独立会话，避免连续验收复用公网 IP 状态');
assert.match(onlineVerifier, /baseline === '1\.0\.83'[\s\S]{0,180}recoverySessionQuery[\s\S]{0,260}full-check/,
  'v1.0.83 完成桥接后的基线检测必须继续使用同一验收会话');
assert.match(onlineVerifier, /label\.includes\('下载'\) \? 120000 : 30000/,
  '大文件下载可使用120秒超时，其他线上验收请求必须保持30秒超时');
assert.match(onlineVerifier, /AbortSignal\.timeout\(timeoutMs\)/,
  '线上发布验收的每个网络请求必须设置超时，禁止永久挂起');
assert.doesNotMatch(onlineVerifier, /changelog\.includes\('自动更新'\)/,
  'UTF-8 中文校验不得依赖某个固定更新文案');
assert.match(releaseSmokePowerShell, /function Restore-OriginalInstallationState/,
  '真实升级冒烟测试必须集中恢复原注册信息、快捷方式和安装缓存');
assert.match(
  releaseSmokePowerShell,
  /Restore-OriginalInstallationState[\s\S]*Start-Sleep -Seconds 5[\s\S]*Restore-OriginalInstallationState/,
  '真实升级冒烟测试必须在NSIS退出竞态后再次恢复原安装状态'
);

console.log('更新流程契约测试通过：启动顺序、差分下载、续传兜底、跨多版本、自动安装和更新内容展示均已覆盖');
