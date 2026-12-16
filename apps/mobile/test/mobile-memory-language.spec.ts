import { test, expect, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// Use the workspace's existing browser build tools without adding them to the native app.
if (process.env['QC_MOBILE_CHROME'] === '1') test.use({ channel: 'chrome' });
const mobile = resolve(__dirname, '..');
const mac = createRequire(resolve(mobile, '../mac/package.json'));
const esbuild = mac('esbuild') as {
  build: (options: Record<string, unknown>) => Promise<{ outputFiles: { text: string }[] }>;
};

// Render the real settings, forms, choice controls and locale store in Chromium.
// Only native primitives, device APIs and the session are replaced.
const host = `
import React from 'react';
export const StyleSheet = { create: x => x };
export const View = ({ children }) => <div>{children}</div>;
export const Modal = View, ScrollView = View, KeyboardAvoidingView = View;
export const Text = ({children, accessibilityRole}) =>
  <span role={accessibilityRole === 'header' ? 'heading' : accessibilityRole}>{children}</span>;
export const TextInput = ({accessibilityLabel, placeholder, value, onChangeText}) =>
  <input aria-label={accessibilityLabel} placeholder={placeholder} value={value}
    onChange={event => onChangeText(event.target.value)} />;
export const Pressable = ({accessibilityLabel, accessibilityState, children, onPress, disabled}) =>
  <button aria-label={accessibilityLabel} aria-pressed={accessibilityState?.selected}
    disabled={disabled} onClick={onPress}>{children}</button>;
export const ActivityIndicator = () => null, SymbolIcon = () => null, OptionPickerSheet = () => null;
export const Alert = {alert(title, body, buttons) {
  document.querySelector('output').textContent = title+' · '+body;
  const dialog = document.querySelector('aside');
  dialog.replaceChildren();
  for(const item of buttons ?? []) {
    const button = document.createElement('button');
    button.textContent = item.text;
    button.onclick = () => { dialog.replaceChildren(); item.onPress?.(); };
    dialog.append(button);
  }
}};
export const hapticSelection = () => {};
export const AccessibilityInfo = {
  isReduceMotionEnabled: async () => matchMedia('(prefers-reduced-motion: reduce)').matches,
  addEventListener: () => ({remove: () => {}}),
};
export const useTheme = () => ({theme:{colors:{}}});
export const uuid = {v4: () => crypto.randomUUID()};
export const getPermissionsAsync = async () => ({granted:false});
export const requestPermissionsAsync = getPermissionsAsync;
export const iosPushEnvironment = async () => null; export const getIosPushNotificationServiceEnvironmentAsync = async () => null;
export const getDevicePushTokenAsync = async () => { throw Error('Unexpected push request'); };
export const fetch = () => { throw Error('Unexpected network request'); };
const client = {
  projects:{list:async()=>({items:[]})},
  memory:{
    list:async()=>({items:[],views:[],pending:2,policies:[],background:true}),
    apply:async()=>{throw new Error('Unexpected write');}
  },
  reminders:{
    list:async()=>({
      goals:[{id:'goal',title:'練習寫作',status:'active'}],rules:[],
      notifications:[{id:'n',status:'accepted',channel:'mobile',is_current_device:true,
        attempts:1,message:'練習寫作',created_at:'2030-01-01T00:00:00Z'}],
      decisions:[{id:'d',reason:'missed_day',created_at:'2030-01-01T00:00:00Z'}]
    })
  }
};
export const useSession = () => ({client,status:'online',endpointEpoch:1,changeEpoch:0});
`;

const entry = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { LOCALES, LOCALE_NAMES, setLanguagePreference } from './src/i18n';
import { ChatMemoryControls, useChatMemory, Sources } from './src/components/ChatMemoryControls';
import { MemorySettings } from './src/components/MemorySettings';
import { ReminderSettings } from './src/components/ReminderSettings';
function Chat() {
  return <ChatMemoryControls memory={useChatMemory('bot')} />;
}
createRoot(document.getElementById('root')).render(<>
  {LOCALES.map(locale => <button key={locale}
    onClick={()=>setLanguagePreference(locale)}>{LOCALE_NAMES[locale]}</button>)}
  <Chat />
  <Sources uses={[{id:'fixture',kind:'memory',title:'練習寫作',revision:'2'}]} />
  <MemorySettings onClose={()=>{}} />
  <ReminderSettings onClose={()=>{}} />
  <output /><aside />
</>);
`;

type HostPlugin = {
  onResolve(options: { filter: RegExp }, resolve: () => { path: string; namespace: string }): void;
  onLoad(
    options: { filter: RegExp; namespace: string },
    load: () => { contents: string; loader: string; resolveDir: string },
  ): void;
};

async function renderMobile(page: Page, fixture = host, app = entry) {
  const { outputFiles } = await esbuild.build({
    stdin: { contents: app, resolveDir: mobile, loader: 'jsx' },
    nodePaths: [resolve(mobile, '../mac/node_modules')],
    bundle: true,
    write: false,
    platform: 'browser',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'mobile-host',
        setup(builder: HostPlugin) {
          builder.onResolve(
            {
              filter:
                /^(react-native|expo(-[\w-]+|\/fetch)?|.*\/(session|theme|haptics|SymbolIcon|OptionPickerSheet|iosPushEnvironment))$/,
            },
            () => ({ path: 'host', namespace: 'fixture' }),
          );
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: fixture,
            loader: 'jsx',
            resolveDir: mobile,
          }));
        },
      },
    ],
  });
  const bundle = outputFiles[0];
  if (!bundle) throw new Error('Missing mobile test bundle');
  await page.route('**/*', (route) => route.abort());
  await page.route('https://mobile.invalid/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
  );
  await page.emulateMedia({
    reducedMotion: process.env.QC_E2E_MOTION === 'on' ? 'no-preference' : 'reduce',
  });
  await page.goto('https://mobile.invalid/');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addScriptTag({ content: bundle.text });
  return errors;
}

test('mobile memory, chat and reminder controls follow a live language switch without losing drafts', async ({
  page,
}) => {
  const errors = await renderMobile(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const text = (name: string) => page.getByText(name, { exact: true });
  await expect(text('對話記憶')).toBeVisible();
  await button('只讀').click();
  await button('新增個人記憶').click();
  await page.getByLabel('要記住的內容').fill('保留原文');
  await button('練習寫作').click();
  await button('新增提醒規則').click();
  await expect(page.getByPlaceholder('例如 Asia/Taipei')).toBeVisible();
  await button('每週').click();
  await button('一').click();

  await button('简体中文').click();
  await expect(text('主动提醒')).toBeVisible();
  await expect(button('只读')).toHaveAttribute('aria-pressed', 'true');
  await expect(text('只参考已有记忆。聊天记录仍会保留。')).toBeVisible();
  await expect(page.getByLabel('要记住的内容')).toHaveValue('保留原文');
  await expect(button('所有已注册的移动设备')).toBeVisible();
  await expect(page.getByPlaceholder('例如“标题请保持简短”')).toBeVisible();
  await button('查看并授权').click();
  await expect(page.getByRole('status')).toHaveText('请检查提醒设置 · 请选择星期。');

  await button('English').click();
  await expect(button('Read only')).toHaveAttribute('aria-pressed', 'true');
  await expect(button('Used 1 memory')).toBeVisible();
  await expect(page.getByLabel('What to remember')).toHaveValue('保留原文');
  await expect(button('Weekly')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByPlaceholder('For example, America/New_York')).toBeVisible();
  await button('Mon').click();
  await button('Review and authorize').click();
  await expect(page.getByRole('status')).toContainText(
    'Authorize reminder · 練習寫作 Weekly on Mon at 18:00',
  );
  await expect(page.getByRole('status')).toContainText('Interval 60 min · Quiet hours 22:00–08:00');
  await page.getByRole('complementary').getByRole('button', { name: 'Cancel' }).click();
  await button('Register this device').click();
  await page
    .getByRole('complementary')
    .getByRole('button', { name: 'Register this device' })
    .click();
  await expect(page.getByRole('alert')).toHaveText('Allow notifications in system settings.');
  await button('Notifications').click();
  await expect(page.getByText(/Accepted, delivery unconfirmed · Attempts 1/u)).toBeVisible();
  await expect(button('Helpful')).toBeVisible();
  await button('Decision log').click();
  await expect(text('Missed the scheduled day')).toBeVisible();

  await button('Used 1 memory').click();
  await expect(text('Memory · Version 2')).toBeVisible();
  await button('View original source').click();
  await expect(text('The source for this version is no longer available.')).toBeVisible();
  await button('繁體中文').click();
  await expect(text('記憶 · 版本 2')).toBeVisible();
  await expect(text('此版本的來源已無法查看。')).toBeVisible();
  await expect(text('已錯過當天時段')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText('未允許通知，請在系統設定中開啟。');
  await expect(button('只讀')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('要記住的內容')).toHaveValue('保留原文');
  expect(errors).toEqual([]);
});

const reviewHost =
  host +
  `
const source={id:'e',revision:2,text:'請用實際訪談作開場',event_at:'2026-01-01T00:00:00Z'};
const use={id:'m',kind:'memory',revision:'2',title:'短句',sources:[source],sentences:['採訪使用短句']};
let item={id:'proposal',revision:1,scope:'personal',status:'pending',operation:'add',after:'訪談先寫故事',before:[],reason:'原文支持',support:[source],counterevidence:[],exceptions:[],expires_at:'2099-01-01T00:00:00Z'};
let settings={revision:2,project_id:'p',semantic:true,summaries:false,paused:false};
client.projects.list=async()=>({items:[{id:'p',name:'訪談專欄'}]});
client.memory={
  list:async()=>({items:[],views:[],policies:[],usage:{cost:0,runs:1,elapsed_ms:5},pending:0,background:true,capabilities:{reviews:true,summaries:true},background_state:settings,review_count:item.status==='pending'?1:0,state_revision:item.revision}),
  reviews:async()=>({items:item.status==='pending'?[item]:[],next_cursor:null}),
  review:async()=>item,
  resolve:async (id,a)=>{
    if(id!==item.id||a.revision!==item.revision||!a.idempotency_key)throw Error('Invalid decision');
    if(a.action==='edit')item={...item,revision:item.revision+1,after:a.content};
    else if(a.action==='approve'&&item.revision===2)item={...item,status:'approved'};
    else throw Error('Unexpected decision');
    return item;
  },
  apply:async a=>{
    if(a.op!=='review_settings'||a.revision!==settings.revision||a.project_id!=='p'||!a.semantic||a.paused)throw Error('Unexpected settings');
    settings={...settings,summaries:a.summaries,revision:a.revision+1};
    return client.memory.list();
  },
  uses:async id=>{
    if(id!=='turn')throw Error('Unexpected turn');
    return {supplied:[use],applied:[use],cited:[]};
  },
};
`;

for (const width of [390, 1024]) {
  test('mobile review and turn attribution at ' + String(width), async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const errors = await renderMobile(
      page,
      reviewHost,
      entry.replace('<Sources uses=', '<Sources turnId="turn" uses='),
    );
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('待確認 · 1').click();
    await expect(page.getByText('改後 · 訪談先寫故事')).toBeVisible();
    await button('查看依據與審核').click();
    await expect(page.getByText(/請用實際訪談作開場/)).toBeVisible();
    await button('修改提案').click();
    await page.getByLabel('修改提案').fill('訪談先寫當時的情景');
    await button('儲存並重新確認').click();
    await expect(page.getByText('新增 · 版本 2')).toBeVisible();
    await expect(button('核准')).toHaveCount(0);
    await button('查看依據與審核').click();
    await button('核准').click();
    await expect(button('待確認 · 0')).toBeVisible();
    await expect(page.getByText('已核准', { exact: true })).toBeVisible();
    await button('設定').click();
    await expect(button('已核准摘要')).toContainText('已停用');
    await button('已核准摘要').click();
    await expect(button('已核准摘要')).toContainText('已啟用');
    await button('參考了 1 條記憶').click();
    for (const text of ['本次提供 · 1', '本次套用 · 1', '實際引用 · 0'])
      await expect(page.getByText(text, { exact: true })).toBeVisible();
    await expect(page.getByText('採訪使用短句', { exact: true })).toHaveCount(2);
    expect(errors).toEqual([]);
  });
}
