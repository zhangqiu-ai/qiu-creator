import { getLocale, type Locale } from './index.ts';

// Keep all three translations together so a missing locale is a type error.
type Copy = readonly [traditional: string, simplified: string, english: string];
const index = { 'zh-Hant': 0, 'zh-Hans': 1, en: 2 } as const satisfies Record<Locale, number>;
const messages = {
  relay: ['外出連線', '外出连接', 'Remote access'],
  home: ['家裡 Wi-Fi', '家里 Wi-Fi', 'Home Wi-Fi'],
  remoteAddress: ['遠端位址', '远程地址', 'Remote address'],
  macConnection: ['Mac 連線', 'Mac 连接', 'Mac connection'],

  modeAuto: ['自動', '自动', 'Auto'],
  modeHome: ['家裡', '家里', 'Home'],
  modeAway: ['外出', '外出', 'Away'],
  modeOther: ['遠端', '远程', 'Remote'],
  routes: ['路線', '线路', 'Routes'],
  inUse: ['使用中', '使用中', 'In use'],
  standby: ['待命', '待命', 'Ready'],
  notHome: ['現在不在家', '现在不在家', 'Not at home'],
  notSet: ['未設定', '未设置', 'Not set'],
  unreachableShort: ['連不上', '连不上', "Can't reach"],
  notRunning: ['沒有打開，已略過', '没有打开，已跳过', 'Not running, skipped'],
  enrollAgainShort: ['要重新登記', '要重新登记', 'Enroll again'],
  cannotReachMac: ['連不到 Mac', '连不到 Mac', "Can't reach Mac"],
  reachFailed: [
    '連不到 Mac，請稍後再試',
    '连不到 Mac，请稍后再试',
    "Can't reach the Mac. Try again soon.",
  ],

  thisPhone: ['這台手機', '这台手机', 'This iPhone'],
  thisPad: ['這台 iPad', '这台 iPad', 'This iPad'],
  phone: ['手機', '手机', 'iPhone'],
  pad: ['iPad', 'iPad', 'iPad'],
  expires: ['{date} 到期', '{date} 到期', 'Until {date}'],
  enrolled: ['已登記', '已登记', 'Enrolled'],
  ended: ['已失效', '已失效', 'Ended'],
  useCode: ['用代碼登記', '用代码登记', 'Enroll with a code'],
  relayFooter: [
    '在 Mac 的「外出連線」登記後，出門也能連到 Mac。',
    '在 Mac 的「外出连接」登记后，出门也能连到 Mac。',
    'Enroll from Remote access on the Mac to connect when you are out.',
  ],
  diagnostics: ['連線診斷', '连接诊断', 'Connection check'],

  slowTitle: ['連線比平常慢', '连接比平时慢', 'Slower than usual'],
  slowBody: [
    'Shadowrocket 可能讓它走了代理。',
    'Shadowrocket 可能让它走了代理。',
    'Shadowrocket may be sending it through a proxy.',
  ],
  slowNetworkTitle: ['目前網路較慢', '目前网络较慢', 'The network is slow'],
  slowNetworkBody: [
    '換個位置或換 Wi-Fi 可能會好一點。',
    '换个位置或换 Wi-Fi 可能会好一点。',
    'Another spot or Wi-Fi network may be better.',
  ],
  unreachableBody: [
    '確認 Mac 已開機、接著電源，也連得上網路。',
    '确认 Mac 已开机、接着电源，也连得上网络。',
    'Check that the Mac is on, plugged in and online.',
  ],
  unreachableVpnBody: [
    '確認 Mac 已開機、接著電源，並檢查 Shadowrocket 的直連設定。',
    '确认 Mac 已开机、接着电源，并检查 Shadowrocket 的直连设置。',
    'Check that the Mac is on and plugged in, and that Shadowrocket connects directly.',
  ],
  endedTitle: ['{device}要重新登記', '{device}要重新登记', 'Enroll {device} again'],
  endedBody: [
    '回到家裡的 Wi-Fi，在 Mac 打開「外出連線」再掃一次 QR code。',
    '回到家里的 Wi-Fi，在 Mac 打开「外出连接」再扫一次 QR code。',
    'On your home Wi-Fi, open Remote access on the Mac and scan the QR code again.',
  ],
  tailscaleOffTitle: ['Tailscale 沒有打開', 'Tailscale 没有打开', 'Tailscale is not running'],
  tailscaleOffBody: [
    '請先關閉 Shadowrocket，再開啟 Tailscale。',
    '请先关闭 Shadowrocket，再开启 Tailscale。',
    'Turn off Shadowrocket first, then turn on Tailscale.',
  ],
  viewSteps: ['查看設定步驟', '查看设置步骤', 'See the steps'],
  dismissNotice: ['關閉提示', '关闭提示', 'Dismiss'],

  now: ['現在', '现在', 'Now'],
  route: ['路線', '线路', 'Route'],
  responseTime: ['反應時間', '响应时间', 'Response time'],
  recent: ['最近：{values}', '最近：{values}', 'Recent: {values}'],
  usual: ['平常', '平时', 'Usually'],
  causes: ['可能的原因', '可能的原因', 'Possible causes'],
  vpn: ['{device}的 VPN', '{device}的 VPN', 'VPN on {device}'],
  on: ['開著', '开着', 'On'],
  off: ['沒開', '没开', 'Off'],
  address: ['外出連線的位址', '外出连接的地址', 'Remote access address'],
  addressByVpn: ['由 VPN 代管', '由 VPN 代管', 'Set by the VPN'],
  addressByVpnHint: [
    'Shadowrocket 開著時是正常的',
    'Shadowrocket 开着时是正常的',
    'Normal while Shadowrocket is on',
  ],
  addressNormal: ['正常', '正常', 'Normal'],
  addressUnknown: ['還沒連過', '还没连过', 'Not used yet'],
  recheck: ['重新檢查', '重新检查', 'Check again'],
  copyDiagnostics: ['複製診斷結果', '复制诊断结果', 'Copy results'],
  copied: ['已複製', '已复制', 'Copied'],

  stepsTitle: ['讓外出連線直連', '让外出连接直连', 'Connect directly'],
  step1: [
    '打開 Shadowrocket，確認首頁「全局路由」是「配置」',
    '打开 Shadowrocket，确认首页「全局路由」是「配置」',
    'Open Shadowrocket and check that Global Routing is set to Config',
  ],
  step2: [
    '進「配置」，點使用中設定檔右邊的 ⓘ，再進「规则」',
    '进「配置」，点使用中配置文件右边的 ⓘ，再进「规则」',
    'Open Config, tap ⓘ next to the active file, then Rules',
  ],
  step3One: ['點右上角 ＋，加入這一條', '点右上角 ＋，加入这一条', 'Tap + and add this rule'],
  step3Two: ['點右上角 ＋，加入這兩條', '点右上角 ＋，加入这两条', 'Tap + and add these rules'],
  step4One: ['把它移到最上面', '把它移到最上面', 'Move it to the top'],
  step4Two: ['把兩條移到最上面', '把两条移到最上面', 'Move both to the top'],
  step5: [
    '關閉再打開一次 Shadowrocket',
    '关闭再打开一次 Shadowrocket',
    'Turn Shadowrocket off and on again',
  ],
  stepsFooter: [
    '設定檔如果會自動更新，更新後要再加一次。',
    '配置文件如果会自动更新，更新后要再加一次。',
    'If the config file updates itself, add them again afterwards.',
  ],
  stepsDone: ['設好了，重新檢查', '设好了，重新检查', 'Done, check again'],
  copy: ['複製', '复制', 'Copy'],
  copyRule: ['複製第 {n} 條規則', '复制第 {n} 条规则', 'Copy rule {n}'],

  codePlaceholder: ['貼上或輸入 Mac 上的代碼', '粘贴或输入 Mac 上的代码', 'Code from the Mac'],
  codeHint: [
    '在 Mac 的「外出連線」按「掃不了？用代碼」。',
    '在 Mac 的「外出连接」按「扫不了？用代码」。',
    'On the Mac, open Remote access and choose to use a code.',
  ],
  codeInvalid: [
    '代碼不完整，請再看一次 Mac 上的代碼。',
    '代码不完整，请再看一次 Mac 上的代码。',
    'That code is incomplete. Check it on the Mac.',
  ],
  enroll: ['登記', '登记', 'Enroll'],
  paste: ['貼上', '粘贴', 'Paste'],
  close: ['關閉', '关闭', 'Close'],

  runTitle: ['正在登記{device}', '正在登记{device}', 'Enrolling {device}'],
  runBody: ['請留在家裡的 Wi-Fi。', '请留在家里的 Wi-Fi。', 'Stay on your home Wi-Fi.'],
  stepFinding: ['找到 Mac', '找到 Mac', 'Find the Mac'],
  stepProving: ['確認是你的{device}', '确认是你的{device}', 'Confirm your {device}'],
  stepFinishing: ['完成登記', '完成登记', 'Finish'],
  okTitle: ['可以帶出門了', '可以带出门了', 'Ready to go out'],
  okBody: [
    '有效到 {date}。在家連線時會自動延長。',
    '有效到 {date}。在家连接时会自动延长。',
    'Valid until {date}. It renews by itself at home.',
  ],
  expiredTitle: ['QR code 過期了', 'QR code 过期了', 'This QR code has expired'],
  expiredBody: [
    '在 Mac 按「重新產生」，再用相機掃一次。',
    '在 Mac 按「重新生成」，再用相机扫一次。',
    'Make a new one on the Mac, then scan it with the camera.',
  ],
  expiredCodeTitle: ['代碼不能用了', '代码不能用了', "This code doesn't work"],
  expiredCodeBody: [
    '可能打錯或過期了。在 Mac 按「重新產生」，再輸入一次。',
    '可能输错或过期了。在 Mac 按「重新生成」，再输入一次。',
    'It may be mistyped or expired. Make a new one on the Mac and enter it.',
  ],
  awayTitle: ['要在家裡登記', '要在家里登记', 'Enroll at home'],
  awayBody: [
    '{device}現在連不到 Mac。連上家裡的 Wi-Fi 後再試。',
    '{device}现在连不到 Mac。连上家里的 Wi-Fi 后再试。',
    "{device} can't reach the Mac. Join your home Wi-Fi and try again.",
  ],
  unpairedTitle: ['先和 Mac 配對', '先和 Mac 配对', 'Pair with the Mac first'],
  unpairedBody: [
    '在 Mac 的「本機服務」產生 6 位配對碼，配對後再掃一次。',
    '在 Mac 的「本机服务」生成 6 位配对码，配对后再扫一次。',
    'Get a 6-digit pairing code under Local service on the Mac, pair, then scan again.',
  ],
  offTitle: ['Mac 沒有開外出連線', 'Mac 没有开外出连接', 'Remote access is off'],
  offBody: [
    '在 Mac 的「外出連線」打開後再試。',
    '在 Mac 的「外出连接」打开后再试。',
    'Turn on Remote access on the Mac, then try again.',
  ],
  notProvenTitle: ['沒辦法確認這台 Mac', '没办法确认这台 Mac', "This Mac couldn't be confirmed"],
  notProvenBody: [
    '沒有登記，也沒有存下任何東西。請在 Mac 重新產生後再試。',
    '没有登记，也没有存下任何东西。请在 Mac 重新生成后再试。',
    'Nothing was enrolled or saved. Make a new code on the Mac and try again.',
  ],
  oldMacTitle: ['先更新 Mac', '先更新 Mac', 'Update the Mac first'],
  oldMacBody: [
    '這個版本的 Mac 還沒有外出連線。',
    '这个版本的 Mac 还没有外出连接。',
    "This version on the Mac doesn't have Remote access yet.",
  ],
  failedTitle: ['沒有登記成功', '没有登记成功', "Enrollment didn't finish"],
  failedBody: [
    '請留在家裡的 Wi-Fi 再試一次。如果還是不行，在 Mac 重新產生。',
    '请留在家里的 Wi-Fi 再试一次。如果还是不行，在 Mac 重新生成。',
    'Stay on your home Wi-Fi and try again. If it still fails, make a new code on the Mac.',
  ],
  cancel: ['取消', '取消', 'Cancel'],
  done: ['完成', '完成', 'Done'],
  gotIt: ['好', '好', 'OK'],
  useCodeInstead: ['改用代碼', '改用代码', 'Use a code instead'],
  enterAgain: ['重新輸入', '重新输入', 'Enter again'],
  tryAgain: ['再試一次', '再试一次', 'Try again'],
  later: ['之後再說', '以后再说', 'Not now'],
  tooLargeAway: [
    '外出時不能傳 50 MB 以上的檔案。回到家裡的 Wi-Fi 再傳。',
    '外出时不能传 50 MB 以上的文件。回到家里的 Wi-Fi 再传。',
    'Files over 50 MB have to wait until you are on your home Wi-Fi.',
  ],
  videoTooLargeAway: [
    '這段影片有 {size}，外出時不能播放 50 MB 以上的影片。回到家裡的 Wi-Fi 再看。',
    '这段视频有 {size}，外出时不能播放 50 MB 以上的视频。回到家里的 Wi-Fi 再看。',
    'This video is {size}. Videos over 50 MB have to wait for your home Wi-Fi.',
  ],
  videoSize: [
    '{size}，全部載完約 {time}',
    '{size}，全部加载完约 {time}',
    '{size}, about {time} to load it all',
  ],
  videoMayPause: ['邊載邊播可能會停頓', '边加载边播放可能会停顿', 'It may pause while it loads'],
  play: ['播放', '播放', 'Play'],
  compressed: ['壓縮圖', '压缩图', 'Smaller copy'],
  original: ['原圖', '原图', 'Original'],
  loadOriginal: ['載入原圖', '加载原图', 'Load original'],
  loadOriginalSize: ['載入原圖（{size}）', '加载原图（{size}）', 'Load original ({size})'],
  progress: [
    '{loaded} / {total}，剩約 {time}',
    '{loaded} / {total}，剩约 {time}',
    '{loaded} of {total}, about {time} left',
  ],
  loadingOriginal: ['正在載入原圖…', '正在加载原图…', 'Loading the original…'],
  about: ['約 {time}', '约 {time}', 'About {time}'],
  seconds: ['{s} 秒', '{s} 秒', '{s} s'],
  minutes: ['{m} 分 {s} 秒', '{m} 分 {s} 秒', '{m} min {s} s'],
  originalFailed: [
    '原圖沒有載入，先顯示壓縮圖。',
    '原图没有加载，先显示压缩图。',
    "The original didn't load, so this is the smaller copy.",
  ],
  goPair: ['去配對', '去配对', 'Pair now'],
} satisfies Record<string, Copy>;

export type RelayMessage = keyof typeof messages;

export function waitTime(seconds: number): string {
  return seconds < 60
    ? rt('seconds', { s: String(seconds) })
    : rt('minutes', { m: String(Math.floor(seconds / 60)), s: String(seconds % 60) });
}

export function rt(key: RelayMessage, params: Readonly<Record<string, string>> = {}): string {
  const copy: Copy = messages[key];
  return copy[index[getLocale()]].replace(
    /\{(\w+)\}/g,
    (whole, name: string) => params[name] ?? whole,
  );
}
