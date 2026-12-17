import { fillTemplate } from './template.ts';
import { getLocale, type Locale } from './index.ts';

// All three languages sit together so a missing one is a type error.
type Copy = readonly [traditional: string, simplified: string, english: string];
const index = { 'zh-Hant': 0, 'zh-Hans': 1, en: 2 } as const satisfies Record<Locale, number>;

const messages = {
  // Works page type filter
  typeMenuTitle: ['作品類型', '作品类型', 'Work type'],
  typeSegmentHint: ['再點一下可選擇類型', '再点一下可选择类型', 'Tap again to choose a type'],
  typeSegmentHintAll: ['點一下只看這個類型', '点一下只看这个类型', 'Tap to show only this type'],
  typeEmptyTitle: ['還沒有{type}', '还没有{type}', 'No {type} yet'],
  typeEmptyDesc: [
    '這個類型下還沒有作品。點「全部」或換一個類型看看。',
    '这个类型下还没有作品。点“全部”或换一个类型看看。',
    'There are no works of this type yet. Tap All or pick another type.',
  ],
  typeEmptyFilterTitle: ['找不到符合的{type}', '找不到符合的{type}', 'No matching {type}'],
  // Field buttons
  btnFill: ['AI 填充', 'AI 填充', 'Fill with AI'],
  btnOptimize: ['優化{field}', '优化{field}', 'Improve {field}'],
  btnShorten: ['縮到 {limit} 字', '缩到 {limit} 字', 'Shorten to {limit}'],
  btnTags: ['補標籤', '补标签', 'Add tags'],
  btnCoverPick: ['AI 挑一格', 'AI 挑一格', 'Pick a frame'],
  btnCoverPickPicture: ['AI 挑一張', 'AI 挑一张', 'Pick a picture'],
  btnCoverChange: ['換一張', '换一张', 'Try another'],
  btnUndo: ['撤銷', '撤销', 'Undo'],
  btnBusy: ['填寫中…', '填写中…', 'Writing…'],
  fieldTitle: ['標題', '标题', 'title'],
  fieldSummary: ['描述', '描述', 'description'],
  fieldSummaryMp: ['摘要', '摘要', 'summary'],
  fieldTags: ['標籤', '标签', 'tags'],
  fieldCover: ['封面', '封面', 'cover'],
  // Fill-all
  fillAll: ['AI 補齊 {count} 項', 'AI 补齐 {count} 项', 'Fill {count} with AI'],
  saveFirstFailed: [
    '先存不了你打的字，所以沒有送出',
    '先存不了你打的字，所以没有送出',
    'Your text could not be saved first, so nothing was sent',
  ],
  adaptLeaveUnsaved: [
    '你打的字還沒存下。可以留在這裡再試，或不儲存直接離開。',
    '你打的字还没存下。可以留在这里再试，或不储存直接离开。',
    'Your text is not saved yet. Stay and try again, or leave without saving.',
  ],
  leaveStay: ['留在這裡', '留在这里', 'Stay here'],
  leaveDiscard: ['不儲存，直接離開', '不储存，直接离开', 'Leave without saving'],
  // Copy for publishing by hand (QC-283)
  copyBtn: ['複製', '复制', 'Copy'],
  copyDone: ['已複製', '已复制', 'Copied'],
  copyAll: ['複製全部', '复制全部', 'Copy all'],
  copyAllLabel: [
    '複製標題、描述和標籤',
    '复制标题、描述和标签',
    'Copy title, description and tags',
  ],
  copyFieldLabel: ['複製{field}', '复制{field}', 'Copy {field}'],
  copyFailed: ['沒能複製，請再試一次', '没能复制，请再试一次', 'Could not copy. Please try again'],
  copyPublishTitle: ['手動發布時複製', '手动发布时复制', 'Copy to publish by hand'],
  copyEmpty: ['還沒有內容', '还没有内容', 'Nothing yet'],
  btnHistory: ['去歷史', '去历史', 'History'],
  fixAll: ['AI 修好 {count} 項', 'AI 修好 {count} 项', 'Fix {count} with AI'],
  pubLeft: ['還差 {count} 項', '还差 {count} 项', '{count} left'],
  pubOtherLabel: ['另一項檢查', '另一项检查', 'Another check'],
  pubOtherTodo: [
    '這一項還沒處理，點「去修正」',
    '这一项还没处理，点“去修正”',
    'Not done yet; tap Fix',
  ],
  pubOtherOk: ['已處理', '已处理', 'Done'],
  pubAllGoodAdvice: [
    '都填好了 · {count} 項建議',
    '都填好了 · {count} 项建议',
    'All set · {count|suggestion|suggestions}',
  ],
  pubAdviceCanPublish: [
    '正文比建議的字數長，仍可照發。',
    '正文比建议的字数长，仍可照发。',
    'The body is longer than suggested; you can still publish as is.',
  ],
  candidateStale: [
    '原文已經改過，這句建議不再適用，請再試一次',
    '原文已经改过，这句建议不再适用，请再试一次',
    'The text changed since this suggestion was made; please try again',
  ],
  candidateUnknown: [
    '無法確認原文有沒有改過，請再試一次',
    '无法确认原文有没有改过，请再试一次',
    'Cannot tell whether the text changed since; please try again',
  ],
  applyFailed: [
    '沒能套用這句，請再試一次',
    '没能套用这句，请再试一次',
    'Could not use this suggestion; please try again',
  ],
  chatStale: [
    '這次改寫已不是目前版本',
    '这次改写已不是当前版本',
    'This rewrite is no longer the current version',
  ],
  chatUndoneField: ['已撤銷', '已撤销', 'Undone'],
  undoAllDone: ['已撤銷 {count} 項', '已撤销 {count} 项', 'Undid {count}'],
  undoAllKept: [
    '{names} 你改過，保留不動',
    '{names} 你改过，保留不动',
    '{names} changed since, kept',
  ],
  undoAllLeft: [
    '{names} 沒能撤銷，請再試一次',
    '{names} 没能撤销，请再试一次',
    '{names} could not be undone; try again',
  ],
  filledN: ['AI 填好 {count} 項', 'AI 填好 {count} 项', 'AI filled {count}'],
  undoAllBtn: ['全部撤銷', '全部撤销', 'Undo all'],
  pubGapBadge: ['還差', '还差', 'To do'],
  pubAllGood: ['都好了', '都好了', 'All good'],
  fillOthers: ['AI 補齊其他平台', 'AI 补齐其他平台', 'Fill the other platforms'],
  fillAllDone: ['已補齊', '已补齐', 'All filled'],
  planTitle: ['AI 補齊', 'AI 补齐', 'Fill with AI'],
  planKept: ['已填，不動', '已填，不动', 'Filled, left as is'],
  planShortenRow: [
    '{actual} 字，會改短到 {limit} 字內，可撤銷',
    '{actual} 字，会改短到 {limit} 字内，可撤销',
    '{actual} chars → within {limit}; this edits your text, undoable',
  ],
  planWriteBody: ['寫一段，寫進原稿', '写一段，写进原稿', 'Write one; goes into the draft'],
  planWriteImages: [
    '看圖寫一段，寫進原稿',
    '看图写一段，写进原稿',
    'Look at the pictures; goes into the draft',
  ],
  planWrite: ['寫一段', '写一段', 'Write one'],
  planTagsRow: ['挑 3 到 5 個', '挑 3 到 5 个', 'Pick 3 to 5'],
  planCoverRow: ['挑一格', '挑一格', 'Pick a frame'],
  planCoverRowPicture: ['挑一張', '挑一张', 'Pick a picture'],
  planScopeOne: ['本平台', '本平台', 'This platform'],
  planScopeAll: ['全部平台', '全部平台', 'All platforms'],
  planGo: ['開始填 {count} 項', '开始填 {count} 项', 'Fill {count}'],
  planGoAgree: ['同意並開始填 {count} 項', '同意并开始填 {count} 项', 'Agree and fill {count}'],
  statusDone: ['已填好', '已填好', 'Complete'],
  statusMany: ['差 {count} 項', '差 {count} 项', '{count} to go'],
  statusMissing: ['缺{field}', '缺{field}', 'No {field}'],
  statusOver: ['{field}超 {over} 字', '{field}超 {over} 字', '{field} over by {over}'],
  descLabel: ['描述', '描述', 'Description'],
  descShared: [
    '寫進原稿，各平台共用',
    '写进原稿，各平台共用',
    'Saved in the draft, shared by every platform',
  ],
  descRewrites: [
    '會改原稿，各平台共用',
    '会改原稿，各平台共用',
    'Changes the draft, shared by every platform',
  ],
  descPlaceholder: ['寫幾句話介紹這組圖片', '写几句话介绍这组图片', 'A few lines about this set'],
  coverNeedImage: [
    '作品裡還沒有圖，先加圖才能挑封面。',
    '作品里还没有图，先加图才能挑封面。',
    'Add a picture to the work first, then a cover can be picked.',
  ],
  coverUnset: ['尚未設定', '尚未设定', 'Not set'],
  coverChange: ['更換或 AI 生成…', '更换或 AI 生成…', 'Change or generate…'],
  planFrom: ['參考：{material}', '参考：{material}', 'Based on: {material}'],
  planCost: ['最多約 US${cost}', '最多约 US${cost}', 'At most about US${cost}'],
  planCostUnknown: [
    '費用未知，送出前請確認',
    '费用未知，送出前请确认',
    'Cost unknown — check before sending',
  ],
  planSend: [
    '內容會送到 {name}（{company}）處理。',
    '内容会送到 {name}（{company}）处理。',
    'Content is sent to {name} ({company}).',
  ],
  planStart: ['開始填寫', '开始填写', 'Start'],
  planNothing: ['這個平台都填好了。', '这个平台都填好了。', 'This platform is complete.'],
  close: ['關閉', '关闭', 'Close'],
  cancel: ['取消', '取消', 'Cancel'],
  // Material
  matBody: ['正文', '正文', 'the text'],
  matTitle: ['標題', '标题', 'title'],
  matDescription: ['描述', '描述', 'description'],
  matVideo: ['視頻分析結果', '视频分析结果', 'video analysis'],
  matImages: ['{count} 張圖（縮小後）', '{count} 张图（缩小后）', '{count} pictures (shrunk)'],
  matTags: ['標籤', '标签', 'tags'],
  // Progress and result lines
  progress: [
    '正在填 {platform} · 第 {at} 項，共 {total} 項',
    '正在填 {platform} · 第 {at} 项，共 {total} 项',
    'Filling {platform} · {at} of {total}',
  ],
  backgroundNote: [
    '切到別處也會繼續，回來會看到結果。',
    '切到别处也会继续，回来会看到结果。',
    'It keeps going in the background; the result is here when you return.',
  ],
  doneOne: ['已寫入{field}', '已写入{field}', 'Wrote the {field}'],
  doneMany: ['已寫入 {count} 項', '已写入 {count} 项', 'Wrote {count} fields'],
  outMineKept: [
    'AI 寫好了，但你剛改過這一欄，先保留你的字。',
    'AI 写好了，但你刚改过这一栏，先保留你的字。',
    'The AI wrote its version, but you edited this field meanwhile, so your text stays.',
  ],
  outWritten: ['已寫入', '已写入', 'Written'],
  outOverTarget: [
    '已寫入，比建議長度多 {over} 個',
    '已写入，比建议长度多 {over} 个',
    'Written, {over} over the suggested length',
  ],
  outContentLost: [
    'AI 刪掉了幾段內容，沒有寫入。可以再試一次，或自己刪減。',
    'AI 删掉了几段内容，没有写入。可以再试一次，或自己删减。',
    'The AI cut out several paragraphs, so nothing was written. Try again, or cut it yourself.',
  ],
  outLayoutLost: [
    'AI 把分段接成了一行，沒有寫入。可以再試一次，或自己刪減。',
    'AI 把分段接成了一行，没有写入。可以再试一次，或自己删减。',
    'The AI ran the paragraphs into one line, so nothing was written. Try again, or cut it yourself.',
  ],
  outReferencesChanged: [
    'AI 改動了圖片或連結，沒有寫入。可以再試一次，或自己改。',
    'AI 改动了图片或链接，没有写入。可以再试一次，或自己改。',
    'The AI changed pictures or links, so nothing was written. Try again, or edit it yourself.',
  ],
  refNote: [
    'AI 的版本少了或多了圖片、連結，所以沒有寫入，原稿沒有變動。',
    'AI 的版本少了或多了图片、链接，所以没有写入，原稿没有变动。',
    'The AI version lost or added pictures or links, so nothing was written. Your text is unchanged.',
  ],
  refMissing: ['少了：{items}', '少了：{items}', 'Missing: {items}'],
  refAdded: ['多了：{items}', '多了：{items}', 'Added: {items}'],
  refRetry: ['再試一次', '再试一次', 'Try again'],
  refUseAnyway: ['仍要使用', '仍要使用', 'Use it anyway'],
  refConflictWhy: [
    'AI 的版本少了或多了圖片、連結，所以沒有寫入（不是因為你改過）',
    'AI 的版本少了或多了图片、链接，所以没有写入（不是因为你改过）',
    'Not written: the AI version lost or added pictures or links (not because you edited it)',
  ],
  outCreditsLeftOut: [
    '已寫入，沒有附上配樂授權說明，發布前請自己加上',
    '已写入，没有附上配乐授权说明，发布前请自己加上',
    'Written without the music credits — add them yourself before publishing',
  ],
  btnGenImage: ['用 AI 生成圖片', '用 AI 生成图片', 'Generate a picture with AI'],
  btnStopping: ['正在停止…', '正在停止…', 'Stopping…'],
  errStopFailed: [
    '沒停成，AI 還在寫',
    '没停成，AI 还在写',
    'Could not stop — the AI is still writing',
  ],
  outSame: ['沒有更好的，維持原樣', '没有更好的，维持原样', 'Nothing better — kept as is'],
  outNoImage: [
    '作品裡沒有圖可挑，請先加圖',
    '作品里没有图可挑，请先加图',
    'No picture in the work to pick from',
  ],
  outUserEdited: ['你改過，沒有動', '你改过，没有动', 'You edited it — left alone'],
  outSourceChanged: [
    '正文剛改過，沒有寫入',
    '正文刚改过，没有写入',
    'The text just changed — not written',
  ],
  outOverLimit: [
    '超過 {limit} 字（最短寫到 {actual}），沒有寫入',
    '超过 {limit} 字（最短写到 {actual}），没有写入',
    'Over {limit} (shortest try {actual}) — not written',
  ],
  outWrongLanguage: [
    '語言不符，沒有寫入。可以重試。',
    '语言不符，没有写入。可以重试。',
    'Wrong language — not written. Try again.',
  ],
  outTruncated: [
    '回答被截斷，沒有寫入。可以重試。',
    '回答被截断，没有写入。可以重试。',
    'The answer was cut off — not written. Try again.',
  ],
  outRateLimited: [
    '請求太頻繁，稍後再試',
    '请求太频繁，稍后再试',
    'Too many requests — try again soon',
  ],
  outFailed: [
    '沒填成，欄位沒有變。可以重試。',
    '没填成，字段没有变。可以重试。',
    'Failed — the field is unchanged. Try again.',
  ],
  useCandidate: ['改用這句', '改用这句', 'Use this'],
  // Run errors
  errNoMaterial: [
    '作品裡還沒有可以參考的內容，先寫一些再填。',
    '作品里还没有可以参考的内容，先写一些再填。',
    'There is nothing to write from yet — add some text first.',
  ],
  errNoVision: [
    '這個模型看不了圖，請換一個模型。',
    '这个模型看不了图，请换一个模型。',
    'This model cannot see pictures — choose another.',
  ],
  errConflict: [
    '作品剛被改過，請重新整理後再填。',
    '作品刚被改过，请刷新后再填。',
    'The work just changed — refresh and try again.',
  ],
  errNoKey: [
    'Mac 上還沒設定 AI 金鑰。到 Mac 的設定裡加好再回來。',
    'Mac 上还没设置 AI 密钥。到 Mac 的设置里加好再回来。',
    'No AI key on the Mac yet. Add one in the Mac settings.',
  ],
  errConsent: [
    '還沒同意把內容送到這個服務。',
    '还没同意把内容送到这个服务。',
    'You have not agreed to send content to this service yet.',
  ],
  errBudget: [
    '本月額度用完了。可以到 Mac 的設定調高。',
    '本月额度用完了。可以到 Mac 的设置调高。',
    'This month’s budget is used up. Raise it in the Mac settings.',
  ],
  errTimeout: [
    '等太久了，沒有填。可以重試。',
    '等太久了，没有填。可以重试。',
    'Timed out. Try again.',
  ],
  errOffline: [
    '現在連不上 Mac，沒有送出。連上後再按一次，不會重複扣費。',
    '现在连不上 Mac，没有送出。连上后再按一次，不会重复扣费。',
    'Cannot reach the Mac — nothing was sent. Press again once connected; you will not be charged twice.',
  ],
  errBusy: [
    'AI 服務現在太忙，沒有改。過一會兒再試。',
    'AI 服务现在太忙，没有改。过一会儿再试。',
    'The AI service is busy — nothing changed. Try again in a moment.',
  ],
  errBadKey: [
    'Mac 上的 AI 金鑰無效或沒有權限。到 Mac 的設定檢查後再回來。',
    'Mac 上的 AI 密钥无效或没有权限。到 Mac 的设置检查后再回来。',
    'The AI key on the Mac is invalid or lacks access. Check it in the Mac settings.',
  ],
  errBlocked: [
    '服務拒絕處理這段內容，沒有改。',
    '服务拒绝处理这段内容，没有改。',
    'The service refused this content — nothing changed.',
  ],
  errTruncated: [
    'AI 的回答被截斷了，沒有寫入。可以再試一次。',
    'AI 的回答被截断了，没有写入。可以再试一次。',
    'The AI answer was cut off, so nothing was written. Try again.',
  ],
  docFailed: [
    '沒改成，內容沒有變。可以重試。',
    '没改成，内容没有变。可以重试。',
    'Failed — your text is unchanged. Try again.',
  ],
  errOther: [
    '沒填成，欄位沒有變。可以重試。',
    '没填成，字段没有变。可以重试。',
    'Failed — nothing changed. Try again.',
  ],
  errOldMac: [
    '這台 Mac 的版本還不支援新的 AI 填充，請先更新 Mac 上的 App。手機不會送出，避免改掉你寫好的內容。',
    '这台 Mac 的版本还不支持新的 AI 填充，请先更新 Mac 上的 App。手机不会发送，避免改掉你写好的内容。',
    'This Mac is too old for the new AI fill. Update the Mac app first. Nothing is sent, so your text stays safe.',
  ],
  frameTap: ['點一下載入封面畫面', '点一下载入封面画面', 'Tap to load the cover frame'],
  frameSize: [
    '視頻共 {size}，只取一小段，但可能預讀數十 MB',
    '视频共 {size}，只取一小段，但可能预读数十 MB',
    'The video is {size}; only a small part is needed, but tens of MB may be read ahead',
  ],
  frameNoVideo: [
    '找不到這支視頻檔，沒法顯示封面畫面。',
    '找不到这支视频文件，无法显示封面画面。',
    'The video file is missing, so the cover frame cannot be shown.',
  ],
  frameOffline: [
    '連不上 Mac，封面畫面載不進來。',
    '连不上 Mac，封面画面载不进来。',
    'Cannot reach the Mac to load the cover frame.',
  ],
  frameUnreadable: [
    '這支視頻讀不出封面畫面。',
    '这支视频读不出封面画面。',
    'This video’s cover frame could not be read.',
  ],
  retry: ['重試', '重试', 'Retry'],
  // Consent
  consentTitle: ['第一次使用', '第一次使用', 'First time'],
  consentAgree: ['同意並繼續', '同意并继续', 'Agree and continue'],
  consentNote: [
    '之後可以在 Mac 上撤回；手機上只能同意。',
    '之后可以在 Mac 上撤回；手机上只能同意。',
    'You can withdraw this on the Mac later; the phone can only agree.',
  ],
  consentFailed: [
    '沒能記下同意，請再試一次。',
    '没能记下同意，请再试一次。',
    'Could not save your agreement. Try again.',
  ],
  // Create page
  briefTitle: ['想寫什麼？', '想写什么？', 'What should it say?'],
  briefPlaceholder: [
    '補充重點、對象或口氣；不寫也可以，AI 會照標題寫',
    '补充重点、对象或口气；不写也可以，AI 会照标题写',
    'Add key points, the reader or the tone; or leave it empty and AI writes from the title',
  ],
  lenShort: ['短', '短', 'Short'],
  lenMid: ['中', '中', 'Medium'],
  lenLong: ['長', '长', 'Long'],
  briefCost: [
    '約 {chars} 字 · 預估 US${cost}',
    '约 {chars} 字 · 预估 US${cost}',
    'About {chars} chars · est. US${cost}',
  ],
  btnDraft: ['用 AI 起草', '用 AI 起草', 'Draft with AI'],
  btnMore: ['接著往下寫', '接着往下写', 'Keep writing'],
  docBar: ['AI', 'AI', 'AI'],
  docTitle: ['AI', 'AI', 'AI'],
  docPolish: ['潤色', '润色', 'Polish'],
  docShorten: ['縮短', '缩短', 'Shorten'],
  docExpand: ['補細節', '补细节', 'Add detail'],
  docTone: ['換個語氣…', '换个语气…', 'Change the tone…'],
  docImage: ['配一張圖…', '配一张图…', 'Add a picture…'],
  docAdapt: ['填各平台的標題和描述…', '填各平台的标题和描述…', 'Fill each platform…'],
  toneCasual: ['輕鬆口語', '轻松口语', 'Casual'],
  toneFormal: ['正式', '正式', 'Formal'],
  toneWarm: ['親切', '亲切', 'Warm'],
  docScopeAll: [
    '整篇 · {chars} 字。先選一段，就只改那一段。',
    '整篇 · {chars} 字。先选一段，就只改那一段。',
    'Whole text · {chars} chars. Select a passage first to change only that.',
  ],
  docScopeSel: [
    '選中 {chars} 字，只改這一段。',
    '选中 {chars} 字，只改这一段。',
    '{chars} chars selected: only that passage changes.',
  ],
  docRunning: ['AI 正在寫…', 'AI 正在写…', 'AI is writing…'],
  noteDrafted: ['AI 起草好了', 'AI 起草好了', 'AI wrote a draft'],
  noteDraftedChars: ['AI 起草了 {chars} 字', 'AI 起草了 {chars} 字', 'AI drafted {chars} chars'],
  noteCheckFacts: ['發布前請核對事實', '发布前请核对事实', 'Check the facts before publishing'],
  noteGaps: [
    '還有 {count} 處【待補充】要你補',
    '还有 {count} 处【待补充】要你补',
    '{count|gap|gaps} marked 【待補充】 left for you',
  ],
  noteMore: ['AI 接著寫了 {chars} 字', 'AI 接着写了 {chars} 字', 'AI added {chars} chars'],
  noteRewrote: ['AI 改好了', 'AI 改好了', 'AI changed the text'],
  draftSkipped: [
    '你剛剛寫了內容，所以沒有蓋掉。',
    '你刚刚写了内容，所以没有盖掉。',
    'You just wrote something, so the draft was not written over it.',
  ],
  docNothing: [
    '先寫一點內容，AI 才有東西可改。',
    '先写一点内容，AI 才有东西可改。',
    'Write something first; AI needs text to work on.',
  ],
  selectionStale: [
    '內容改過了，原來選的那段已經對不上。請重新選一段再試。',
    '内容改过了，原来选的那段已经对不上。请重新选一段再试。',
    'The text changed, so the passage you picked no longer lines up. Select it again and retry.',
  ],
  btnStop: ['停止', '停止', 'Stop'],
  errSourceGone: [
    '視頻讀不到或處理失敗，沒有寫入。再按一次「AI 補齊」，確認後重新上傳。',
    '视频读不到或处理失败，没有写入。再按一次“AI 补齐”，确认后重新上传。',
    'The video could not be read or processed, so nothing was written. Press AI fill again and confirm the upload once more.',
  ],
  askTitle: ['先看視頻再填？', '先看视频再填？', 'Watch the video first?'],
  askBody: [
    '要把這支視頻（{size}，約 {secs} 秒）上傳給 {provider} 分析，才有東西可寫。預估費用 {cost}。每次都要你確認，不會記住。',
    '要把这支视频（{size}，约 {secs} 秒）上传给 {provider} 分析，才有东西可写。预估费用 {cost}。每次都要你确认，不会记住。',
    'The video ({size}, about {secs} s) has to be uploaded to {provider} to be analysed before anything can be written. Estimated cost {cost}. You confirm this every time.',
  ],
  askGo: ['上傳並分析', '上传并分析', 'Upload and analyse'],
  askNo: ['先不用', '先不用', 'Not now'],
  costUnknown: ['費用未知', '费用未知', 'cost unknown'],
  fieldTitleCard: ['標題', '标题', 'Title'],
  descHintImage: [
    '寫幾句話介紹這組圖片',
    '写几句话介绍这组图片',
    'Write a few lines about these pictures',
  ],
  descHintVideo: ['介紹這支作品', '介绍这支作品', 'Introduce this video'],
  addPictures: ['加圖片', '加图片', 'Add pictures'],
  pictures: ['圖片', '图片', 'Pictures'],
  acceptConflict: [
    '改好後內容又變了，沒有寫入。請再試一次。',
    '改好后内容又变了，没有写入。请再试一次。',
    'The text changed meanwhile, so nothing was written. Try again.',
  ],
  mineKept: [
    'AI 草稿已存進版本歷史；你剛打的字還在這裡，存檔時會請你選。',
    'AI 草稿已存进版本历史；你刚打的字还在这里，存档时会请你选。',
    'The AI draft is in the version history; what you just typed stays here and you will be asked when saving.',
  ],
  mineChanged: [
    '你又改過內容。要用 AI 的版本嗎？你現在的內容會先存進版本歷史。',
    '你又改过内容。要用 AI 的版本吗？你现在的内容会先存进版本历史。',
    'You changed the text again. Use the AI version? Your current text is saved to the history first.',
  ],
  applyAi: ['套用 AI 版本', '套用 AI 版本', 'Use the AI version'],
  keepMine: ['保留我的', '保留我的', 'Keep mine'],
  lastDone: [
    '上次的改寫好了，還沒套用。',
    '上次的改写好了，还没套用。',
    'The last rewrite is ready and not applied yet.',
  ],
  applyIt: ['套用', '套用', 'Apply'],
  skipIt: ['略過', '略过', 'Skip'],
  undoDone: ['已撤銷', '已撤销', 'Undone'],
  chatUndone: [
    '已撤銷，原稿回到這次改寫之前',
    '已撤销，原稿回到这次改写之前',
    'Undone; the draft is back as it was',
  ],
  cmdTone: ['換個語氣', '换个语气', 'Change the tone'],
  cmdPrompt: ['套用提示詞', '套用提示词', 'Use a saved prompt'],
  cmdFill: ['填充{fields}', '填充{fields}', 'Fill {fields}'],
  cmdOptimize: ['優化{fields}', '优化{fields}', 'Improve {fields}'],
  cmdFillAll: ['補齊平台資料', '补齐平台资料', 'Fill the platform fields'],
  undoKept: ['已改過的欄位保留不動', '已改过的字段保留不动', 'Fields you changed since were kept'],
  undoFailed: [
    '撤銷失敗，請到版本歷史恢復。',
    '撤销失败，请到版本历史恢复。',
    'Undo failed — restore from history.',
  ],
} as const satisfies Record<string, Copy>;

type Key = keyof typeof messages;

type Fields<S extends string> = S extends `${string}{${infer Name}}${infer Rest}`
  ? (Name extends `${infer Base}|${string}` ? Base : Name) | Fields<Rest>
  : never;
type Params<K extends Key> = Fields<(typeof messages)[K][number]>;

export type AiFillKey = Key;

/** The AI-fill words in the interface language. */
export function af<K extends Key>(
  key: K,
  ...args: Params<K> extends never ? [] : [Record<Params<K>, string | number>]
): string {
  const text = messages[key][index[getLocale()]];
  const values: Record<string, string | number> | undefined = args[0];
  return values === undefined ? text : fillTemplate(text, values);
}

/** What a failed run says, by its error key. */
export function runErrorTextOf(key: string): string {
  switch (key) {
    case 'source_gone':
      return af('errSourceGone');
    case 'no_material':
      return af('errNoMaterial');
    case 'no_vision':
      return af('errNoVision');
    case 'revision_conflict':
      return af('errConflict');
    case 'no_key':
      return af('errNoKey');
    case 'consent':
      return af('errConsent');
    case 'budget':
      return af('errBudget');
    case 'timeout':
      return af('errTimeout');
    case 'busy':
      return af('errBusy');
    case 'bad_key':
      return af('errBadKey');
    case 'blocked':
      return af('errBlocked');
    case 'truncated':
      return af('errTruncated');
    case 'offline':
      return af('errOffline');
    case 'old_mac':
      return af('errOldMac');
    default:
      return af('errOther');
  }
}
