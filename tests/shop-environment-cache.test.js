'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

assert.match(main, /const SHOP_ENVIRONMENT_CACHE_LIMIT = 1;/,
  '快速打标只能保留当前店铺窗口，避免隐藏店铺窗口持续占用内存');
assert.match(main, /const shopEnvironmentCache = new Map\(\);/,
  '不同店铺必须分别保存查询环境');
assert.match(main, /function destroyShopEnvironmentsExcept\(accountId = ''\)[\s\S]*destroyShopEnvironment\(cachedAccountId\)/,
  '切换店铺时必须销毁非目标店铺页面窗口');
assert.match(main, /function restoreShopEnvironment\(accountId\)[\s\S]*shopSffContextHeaders = cached\.contextHeaders \|\| null;/,
  '切回店铺时必须同时恢复该店铺自己的页面与签名环境');
assert.match(main, /targetAccountId === activeShopAccountId[\s\S]*environmentReused: true/,
  '重复选择同一店铺不得销毁已经准备好的查询环境');
assert.match(main, /destroyShopEnvironmentsExcept\(targetAccountId\);[\s\S]*activeShopAccountId = targetAccountId;[\s\S]*restoreShopEnvironment\(targetAccountId\)/,
  '跨店铺切换必须先关闭旧店铺窗口，再切换到目标店铺持久分区');
assert.match(main, /function takeShopEnvironmentForLogin\(accountId\)[\s\S]*shopEnvironmentCache\.delete\(normalizedAccountId\)[\s\S]*return win/,
  '重新登录时若旧窗口尚存，必须接管并复用该窗口');
assert.match(main, /SHOP_LOGIN_ENTRY_URL = 'https:\/\/passport\.jd\.com\/common\/loginPage\?from=jzt&ReturnUrl='/,
  '重新登录必须使用京东 JZT 官方登录入口');
assert.match(main, /const originalCookieSnapshot = createShopCookieSnapshot\(existingShopCookies\)/,
  '重新登录前必须备份原 Cookie');
assert.match(main, /if \(!shopLoginFinalized && !appIsQuitting\)[\s\S]*restoreShopCookieSnapshot\(shopSession, originalCookieSnapshot, accountId\)/,
  '取消或失败关闭登录窗口时必须恢复登录前 Cookie');
assert.match(main, /if \(probe\.state === 'login'\) \{[\s\S]*destroyShopEnvironment\(validatingAccountId\)/,
  '轻量检测确认离线后应回收页面窗口以释放内存');
assert.match(main, /if \(!shopLoggedIn\) destroyShopEnvironment\(queryAccountId\)/,
  '查询判定离线后应回收不再使用的页面窗口');
const destroyEnvironmentStart = main.indexOf('function destroyShopEnvironment(accountId) {');
const destroyEnvironmentEnd = main.indexOf('function pruneShopEnvironmentCache', destroyEnvironmentStart);
assert(destroyEnvironmentStart >= 0 && destroyEnvironmentEnd > destroyEnvironmentStart,
  '缺少店铺页面环境回收函数');
const destroyEnvironmentSource = main.slice(destroyEnvironmentStart, destroyEnvironmentEnd);
assert.doesNotMatch(destroyEnvironmentSource, /clearStorageData|clearPartition|cookies\.remove/,
  '回收离线页面窗口时不得清空该账号的持久 Cookie、LocalStorage 或 IndexedDB');
assert.match(main, /updateActiveShopEnvironmentHeaders\(normalized, win\)/,
  '新捕获的签名上下文必须回写到当前店铺缓存');
assert.match(main, /destroyAllShopEnvironments\(\);[\s\S]*if \(shopLoginWindow/,
  '软件退出时必须销毁所有缓存的隐藏店铺窗口');

console.log('店铺独立查询环境缓存测试通过');
