import { Resizable, ResizableHandle, ResizablePanel } from '@ui-sdk/react/resizable';
import { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
import { Button as B } from '@ui-sdk/react/button';
import {
  SegmentedControl as Seg,
  SegmentedControlItem as Item,
} from '@ui-sdk/react/segmented-control';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
  DialogBackdrop,
} from '@ui-sdk/react/dialog';
import { Input } from '@ui-sdk/react/input';
import { Textarea } from '@ui-sdk/react/textarea';

const { Q, toast, clean } = window.QCP;
const snap = window.QC_SNAP['ai-create-article'];
window.QCP.htmlAttrs(snap);
const shell = document.createElement('div');
shell.id = 'root';
shell.innerHTML = snap.root;
const pane = shell.querySelector('.tab-pane:not([hidden])');
shell.querySelectorAll('.tab-pane[hidden]').forEach((node) => node.remove());
const mode = pane.querySelector('.v2-modebar');
const mount = document.getElementById('studio');
const entry = shell.querySelector('.v2-top__end');
entry.replaceChildren();
const attach = (node) => {
  if (node && !node.contains(shell)) node.append(shell);
};
const originalTitle = pane.querySelector('.v2-doc-title');
const originalText = pane.querySelector('.qc-md-editor__content');
const aiPanel = pane.querySelector('section.side');
aiPanel.hidden = true;
pane.querySelector('.v2-stage').remove();
shell.querySelectorAll('.tab-slot:not(:has(.tab--active))').forEach((n) => n.remove());
const media = [
  '../tools/seed-media/tomato.jpg',
  'sprout.svg',
  'basket.svg',
  '../tools/seed-media/jar.jpg',
];
const sites = {
  xhs: {
    name: '小紅書',
    icon: 'xiaohongshu',
    host: 'creator.xiaohongshu.com',
    brand: '創作服務平台',
    types: ['圖文', '影片'],
    action: '發布',
  },
  wx: {
    name: '公眾號',
    icon: 'wechat_mp',
    host: 'mp.weixin.qq.com',
    brand: '微信公眾平台',
    types: ['文章', '貼圖'],
    action: '發表',
  },
  dy: {
    name: '抖音',
    icon: 'douyin',
    host: 'creator.douyin.com',
    brand: '創作者中心',
    types: ['影片', '圖文'],
    action: '發布',
  },
};
const conditions = {
  ready: '待核對',
  login: '未登入',
  wrong: '帳號不符',
  existing: '已有草稿',
  offline: '上傳中斷',
  conflict: '版本衝突',
  manualOnly: '限手動',
  empty: '缺少素材',
  review: '已交還本人',
};
const person = '晚晴的陽台';
const workTitle = '陽台上的第一碗小番茄';
const story = '三月埋下的種子，今天終於紅了。\n早上七點摘下第一碗，留了兩顆，等晚點拌進沙拉。';
const summary = '從播種到結果，記下陽台上第一盆番茄的夏天。';
const tags = '#陽台種菜 #番茄 #收成日記';
const account = '庭院小記';
originalTitle.value = workTitle;
originalText.contentEditable = 'plaintext-only';
originalText.textContent = story;
const photos = document.createElement('div');
photos.className = 'm-local-cover';
for (const src of media) {
  const photo = document.createElement('img');
  photo.src = src;
  photo.alt = '作品素材';
  photos.append(photo);
}
originalText.closest('.qc-md-editor').after(photos);
const caption = document.createElement('div');
caption.className = 'm-local-caption';
caption.textContent = tags;
photos.after(caption);
pane.querySelector('.ui-save').textContent = '本機示例';
function Globe() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9.6" />
      <ellipse cx="12" cy="12" rx="4.3" ry="9.6" />
      <path d="M2.5 12h19" />
    </svg>
  );
}
function Glyph({ name, size = 16, platform = false }) {
  const icons = window.QC_ICONS[platform ? 'platforms' : 'icons'];
  return (
    <span
      className="m-icon"
      style={{ width: size, height: size }}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: icons[name] || '' }}
    />
  );
}
function Group({ name, items, value, select }) {
  return (
    <Seg aria-label={name} className="m-seg" value={value} onValueChange={select}>
      {Object.entries(items).map(([key, label]) => (
        <Item key={key} value={key} className="m-choice">
          {label}
        </Item>
      ))}
    </Seg>
  );
}
function Overlay({ title, detail, close, children }) {
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogBackdrop className="m-shade" />
      <DialogContent className="m-dialog">
        <div className="m-row">
          <DialogTitle>{title}</DialogTitle>
          <DialogClose aria-label="關閉" className="m-btn">
            <Glyph name="close" />
          </DialogClose>
        </div>
        <DialogDescription>{detail}</DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
  );
}
function initial(scene = 'ready') {
  const full = scene === 'review',
    partial = scene === 'offline';
  const existing = scene === 'existing';
  return {
    phase: scene,
    count: full ? 4 : partial ? 2 : 0,
    title: full ? workTitle : existing ? '窗邊的香草盆栽' : '',
    body: full ? story : existing ? '這一篇還沒寫完。' : '',
    topics: full ? tags : '',
    summary: full ? summary : '',
    revision: 12,
    step: 0,
  };
}
const actions = {
  login: '完成模擬登入',
  wrong: '切換帳號',
  existing: '另開新稿',
  offline: '核對後繼續',
  conflict: '重新核對新版',
  empty: '補回素材',
  manualOnly: '我來操作',
  saved: '開啟草稿',
};
function App() {
  const [panel, setPanel] = useState(Q.get('closed') ? 'none' : 'browser');
  const open = panel === 'browser';
  const [sourceTitle, setTitle] = useState(workTitle);
  const [sourceText, setText] = useState(story);
  const [address, setAddress] = useState(null);

  const [recent, setRecent] = useState([]);
  const [history, saveHistory] = useState([]);
  const [future, saveFuture] = useState([]);

  const [platform, setPlatform] = useState(
    Object.hasOwn(sites, Q.get('site')) ? Q.get('site') : 'xhs',
  );
  const site = sites[platform];
  const [type, setType] = useState(
    site.types.includes(Q.get('type')) ? Q.get('type') : site.types[0],
  );
  const video = type === '影片',
    article = type === '文章',
    wx = platform === 'wx';
  const [theme, setTheme] = useState(window.QCP.theme);
  const [view, setView] = useState(Q.has('site') || Q.has('scene') ? 'site' : 'home');
  const [records, setRecords] = useState({});
  const key = platform + type;
  const [data, update] = useState(() =>
    initial(Object.hasOwn(conditions, Q.get('scene')) ? Q.get('scene') : 'ready'),
  );
  const [overlay, show] = useState('');
  const [large, expand] = useState(false);
  const [side, collapse] = useState(false);
  const { phase, title, body, topics, step, count, revision } = data;
  const running = phase === 'running' || phase === 'sending',
    handed = ['review', 'manual', 'demo'].includes(phase);
  const home = view === 'home';
  const max = video ? 1 : article ? 2 : 4;
  const done = phase === 'offline' ? (video ? 0 : article ? 1 : 2) : Math.min(max, count);
  const note = video ? '影片與封面' : article ? '正文圖片與封面' : '4 張圖片';
  const activeAccount = phase === 'wrong' ? account : phase === 'login' ? '尚未登入' : person;
  const patch = (values) => update((old) => ({ ...old, ...values }));
  const stepLabel =
    phase === 'sending'
      ? '正在傳到微信草稿箱'
      : step < max
        ? video
          ? '正在上傳影片'
          : article
            ? ['正在上傳正文圖片', '正在上傳封面'][step]
            : `正在上傳第 ${step + 1} 張，共 4 張`
        : step === max
          ? video
            ? '平台正在處理影片'
            : '正在填寫標題與正文'
          : step === max + 1
            ? video
              ? '正在套用封面與文案'
              : wx
                ? '正在核對排版'
                : '正在加入話題'
            : '正在核對網頁內容';
  const details = {
    ready: ['本次上傳', '上傳後，平台可能儲存草稿。最後由你發布。'],
    login: ['請先登入', '請在平台頁完成登入，再核對帳號。'],
    wrong: ['帳號不符', `原定「${person}」，網頁目前是「${account}」。`],
    existing: ['網頁有未完成的草稿', '原稿會保留，另開空白新稿才會自動填寫。'],
    offline: [
      video ? '影片接收結果不明' : article ? '封面接收結果不明' : '已確認 2 張，第 3 張請核對',
      '請先查看網頁已收到的素材，以免重複上傳。',
    ],
    conflict: ['作品已更新到 r13', '這份核對單仍是 r12。請重新核對後再上傳。'],
    manualOnly: ['此頁僅供手動操作', '可以複製作品文案，在網頁自行填寫並選取素材。'],
    empty: ['缺少素材', '找不到作品的媒體檔案，請先補回原檔。'],
    running: [stepLabel, '你可以隨時停止。已交給平台的素材可能留在草稿中。'],
    sending: [stepLabel, '只建立微信草稿，完成後請自行打開核對。'],
    saved: ['已傳到草稿箱', '請在下方草稿列表打開這一篇。'],
    review: ['已交還本人', '請核對網頁內容、封面與聲明，最後由你在平台頁發布。'],
    manual: ['由你操作', '已停止自動填寫。可在網頁修改，尚未發布。'],
    demo: ['模擬操作完成', '這是離線原型，沒有向任何平台送出作品。'],
  }[phase];
  const stop = () => patch({ phase: 'manual' });
  const mainAction = () => {
    if (running) {
      stop();
      return;
    }
    if (phase === 'offline') {
      show('retry');
      return;
    }
    if (phase === 'manualOnly') {
      stop();
      return;
    }
    if (phase === 'saved') {
      update({ ...initial('review'), title: sourceTitle, body: sourceText, revision });
      return;
    }
    if (phase !== 'ready') {
      update({ ...initial(), revision: phase === 'conflict' ? 13 : revision });
      return;
    }
    patch({ phase: 'running', step: 0 });
  };
  function change(p, t) {
    if (p + t === key) {
      setView('site');
      show('');
      return;
    }
    setRecords({ ...records, [key]: running ? { ...data, phase: 'manual' } : data });
    update(records[p + t] ?? initial());
    setPlatform(p);
    setType(t);
    show('');
    setView('site');
  }
  function reset(scene = 'ready') {
    show('');
    setPanel('browser');
    setView('site');
    update(initial(scene));
  }
  useEffect(() => {
    if (!running) return;
    const abort = () =>
      update((old) =>
        ['running', 'sending'].includes(old.phase) ? { ...old, phase: 'manual' } : old,
      );
    const timer = setTimeout(
      () =>
        update((old) => {
          if (old !== data) return old;
          if (phase === 'sending') return { ...old, phase: 'saved' };
          if (step < max) return { ...old, count: step + 1, step: step + 1 };
          if (step === max)
            return { ...old, step: step + 1, title: sourceTitle, body: sourceText, summary };
          if (step === max + 1) return { ...old, step: step + 1, topics: tags };
          return { ...old, phase: 'review' };
        }),
      phase === 'sending' ? 1550 : step === max + 2 ? 820 : video ? 1120 : 670,
    );
    window.addEventListener('blur', abort);
    document.addEventListener('visibilitychange', abort);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('blur', abort);
      document.removeEventListener('visibilitychange', abort);
    };
  }, [data, running]);
  useEffect(() => {
    window.QCP.theme = theme;
    window.QCP.applyTheme();
    const caption = sourceTitle || '未命名';
    for (const el of [
      mode.querySelector('.v2-modebar__title'),
      shell.querySelector('.tab--active .tab__title'),
    ]) {
      el.textContent = caption;
      el.title = caption;
    }
    pane.querySelector('.v2-status__left .num').textContent = Array.from(sourceText).length + ' 字';
    shell.classList.toggle('m-small', side);
    aiPanel.hidden = panel !== 'ai';
  }, [theme, side, panel, sourceTitle, sourceText]);
  const current = home ? null : { platform, type };
  function navigate(dest, dir) {
    if (running) stop();
    if (dir === 'back') {
      saveFuture([...future, current]);
      saveHistory(history.slice(0, -1));
    } else if (dir === 'forward') {
      saveHistory([...history, current]);
      saveFuture(future.slice(0, -1));
    } else {
      saveHistory([...history, current]);
      saveFuture([]);
    }
    setAddress(null);
    show('');
    if (!dest) {
      setView('home');
      return;
    }
    setRecent((old) => [dest.platform, ...old.filter((p) => p !== dest.platform)]);
    change(dest.platform, dest.type);
  }
  function visit(p) {
    navigate({ platform: p, type: sites[p].types[0] });
  }
  function toggle(which) {
    if (running) stop();
    setPanel(panel === which ? 'none' : which);
    expand(false);
    show('');
  }
  function search(e) {
    e.preventDefault();
    const term = (address ?? '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .split('/')[0];
    const hit = Object.keys(sites).find(
      (k) =>
        term &&
        [
          sites[k].host,
          sites[k].name,
          sites[k].brand,
          k,
          sites[k].name.replace('紅', '红').replace('眾號', '众号'),
        ].some((s) => s === term || s.includes(term)),
    );
    if (hit) visit(hit);
    else toast('離線原型只提供公眾號、小紅書和抖音');
  }
  useEffect(() => {
    function edited() {
      setTitle(originalTitle.value);
      setText(originalText.innerText);
      if (running) stop();
    }
    function outside(e) {
      const b = e.target.closest('button,[role=tab]');
      if (!b || entry.contains(b)) return;
      const name = window.QCP.nameOf(b);
      if (name.includes('收起側欄')) {
        collapse((v) => !v);
        return;
      }
      if (name.includes('工作階段')) {
        if (running) stop();
        show('stage');
        return;
      }
      if (running) stop();
      toast('本次演示右上角的瀏覽器側欄');
    }
    shell.addEventListener('click', outside);
    originalTitle.addEventListener('input', edited);
    originalText.addEventListener('input', edited);
    return () => {
      shell.removeEventListener('click', outside);
      originalText.removeEventListener('input', edited);
      originalTitle.removeEventListener('input', edited);
    };
  });
  const help = handed
    ? phase === 'demo'
      ? '已完成模擬'
      : '尚未發布'
    : running
      ? '自動準備中'
      : phase === 'ready'
        ? '待核對'
        : '需你處理';
  const pack = (
    <aside className="m-pack" aria-label="本機稿件">
      <div className="m-row">
        <h2 aria-live="polite">{details[0]}</h2>
        {!running && <span className="m-rev">r{revision}</span>}
      </div>
      <div className={'m-desc ' + (actions[phase] ? 'm-attn' : '')}>{details[1]}</div>
      {phase !== 'empty' && (
        <div className={'m-grid ' + (video ? 'video' : article ? 'article' : '')}>
          {media.slice(0, max).map((src, i) => (
            <B key={src} aria-label={'放大素材 ' + (i + 1)} onClick={() => show(i + 1)}>
              <img src={src} alt="" />
              <span>
                {video ? '0:21' : article ? (i ? '正文圖' : '封面') : i ? i + 1 : '1  封面'}
              </span>
              {done > (article ? 1 - i : i) && (
                <i>
                  <Glyph name="check" size={13} />
                </i>
              )}
            </B>
          ))}
        </div>
      )}
      {[
        [video ? '影片標題' : '標題', sourceTitle],
        [article ? '正文' : '描述', sourceText],
        [wx ? '摘要' : '話題', wx ? summary : tags],
      ].map(([label, text]) => (
        <section key={label}>
          <div className="m-row">
            <b>{label}</b>
            <B
              className="m-btn copy"
              aria-label={'複製' + label}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(text);
                  toast('已複製' + label);
                } catch {
                  toast('請選取文字後複製');
                }
              }}
            >
              <Glyph name="copy" size={14} />
            </B>
          </div>
          <p>{text}</p>
        </section>
      ))}
      <div className="m-footnote">
        <Glyph name={handed ? 'checkCircle' : 'info'} size={15} />
        {phase === 'review' ? '交還時已核對文字與素材' : `${site.name} · ${note} · ${help}`}
      </div>
    </aside>
  );
  const controls = clean
    ? null
    : createPortal(
        <div className="m-controls">
          <a href="../index.html">原型庫</a>
          <strong>互動原型</strong>
          <span>合成資料 · 不連線</span>
          <label>
            情境
            <select
              aria-label="情境"
              value={home ? '' : Object.hasOwn(conditions, phase) ? phase : ''}
              onChange={(e) => reset(e.target.value)}
            >
              <option disabled value="">
                {home ? '新分頁' : help}
              </option>
              {Object.entries(conditions).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <B onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>
            <Glyph name="appearance" size={14} />
            {theme === 'light' ? '深色' : '淺色'}
          </B>
          <B
            onClick={() => {
              setRecords({});
              reset();
              expand(false);
              setAddress(null);
              saveHistory([]);
              saveFuture([]);
              setRecent([]);
              setView('home');
            }}
          >
            <Glyph name="retry" size={14} />
            重設
          </B>
        </div>,
        document.getElementById('controls'),
      );
  const accountBadge = (
    <>
      <img className="m-avatar" src={media[1]} alt="" />
      {activeAccount}
    </>
  );
  const typeName = article ? '撰寫文章' : wx ? '圖片消息' : video ? '上傳影片' : '上傳圖文';
  const canEdit = handed && phase !== 'demo';
  const pageName = wx ? '公眾號' : site.name;
  const web = (
    <div className={'m-web ' + platform} aria-label={pageName + '後台'}>
      <header>
        <Glyph name={site.icon} size={25} platform />
        {site.brand}
        <span>{accountBadge}</span>
      </header>
      {phase === 'login' ? (
        <div className="m-centered">
          <Glyph name="phone" size={44} />
          <h2>登入{site.name}</h2>
          <p>請在手機上完成掃碼驗證</p>
          <B className="m-submit" onClick={mainAction}>
            模擬掃碼登入
          </B>
        </div>
      ) : phase === 'saved' ? (
        <div className="m-centered">
          <h2>草稿箱</h2>
          <B className="m-draft" onClick={mainAction}>
            <img src={media[0]} alt="" />
            {workTitle} <strong>開啟草稿</strong>
          </B>
        </div>
      ) : (
        <>
          <div className="m-form" key={key}>
            <div className="m-type">
              <b>{typeName}</b>
              <Group
                name="作品類型"
                items={Object.fromEntries(site.types.map((t) => [t, t]))}
                value={type}
                select={(t) => change(platform, t)}
              />
            </div>
            {article && (
              <div className="m-format">
                <strong>正文</strong>　 B　 <em>I</em>　 <u>U</u>　 <Glyph name="listBullet" />　
                <Glyph name="link" />　<Glyph name="image" />
              </div>
            )}
            {!article && (
              <div className="m-drop">
                {done === 0 ? (
                  <>
                    <span className="m-upload">
                      <Glyph name="upload" size={23} />
                    </span>
                    <b>{video ? '上傳影片' : '上傳圖片'}</b>
                    <small>{video ? 'MP4、MOV' : 'JPG、PNG、WEBP'}</small>
                    {canEdit && (
                      <B className="m-pick" onClick={() => patch({ count: max })}>
                        選取範例素材
                      </B>
                    )}
                  </>
                ) : video ? (
                  <div className="m-movie">
                    <video
                      src="../tools/seed-media/balcony.webm"
                      poster={media[0]}
                      controls
                      preload="none"
                    />
                    <div>
                      <b>陽台番茄全記錄</b>
                      <p>00:21 · 影片</p>
                      <p>{running ? stepLabel : '已選取影片'}</p>
                    </div>
                  </div>
                ) : (
                  <div className="m-thumbs">
                    {media.slice(0, done).map((url, i) => (
                      <figure key={url}>
                        <img src={url} alt={'圖片 ' + (i + 1)} />
                        <span>{i ? i + 1 : '封面'}</span>
                      </figure>
                    ))}
                    {running && done < max && (
                      <span className="m-wait">
                        <Glyph name="loader" />
                      </span>
                    )}
                    {canEdit && done < max && (
                      <B className="m-pick" onClick={() => patch({ count: max })}>
                        補齊素材
                      </B>
                    )}
                  </div>
                )}
              </div>
            )}
            <label className="m-title">
              <Input
                aria-label="網頁標題"
                value={title}
                readOnly={!canEdit}
                placeholder={wx ? '請輸入標題' : '填寫標題'}
                onValueChange={(v) => patch({ title: v })}
              />
              <small>{[...title].length} 字</small>
            </label>
            <div className="m-text">
              <Textarea
                aria-label="網頁正文"
                placeholder={
                  article ? '從這裡開始寫正文' : video ? '添加影片描述…' : '寫下你的分享…'
                }
                value={body}
                readOnly={!canEdit}
                onValueChange={(v) => patch({ body: v })}
              />
              {article && done > 0 && <img src={media[1]} alt="正文圖片" />}
              {!wx && (
                <Input
                  aria-label="網頁話題"
                  readOnly={!canEdit}
                  placeholder="# 添加話題"
                  value={topics}
                  onValueChange={(v) => patch({ topics: v })}
                />
              )}
            </div>
            {wx && (
              <label className="m-title">
                <Input
                  aria-label="網頁摘要"
                  readOnly={!canEdit}
                  placeholder="摘要"
                  value={data.summary}
                  onValueChange={(v) => patch({ summary: v })}
                />
              </label>
            )}
            {article && done === 2 && (
              <p className="m-cover">
                封面 <img src={media[0]} alt="文章封面" />
              </p>
            )}
            <div className="m-meta">
              <span>公開範圍</span>
              <select
                aria-label="公開範圍"
                disabled={!canEdit}
                value={data.audience ?? '公開'}
                onChange={(e) => patch({ audience: e.target.value })}
              >
                <option>公開</option>
                <option>僅自己可見</option>
              </select>
            </div>
          </div>
          <footer>
            <B
              className="m-submit"
              disabled={!canEdit || !title.trim() || !body.trim() || !done}
              onClick={() => show('confirm')}
            >
              {site.action}
            </B>
            <B
              className="m-save"
              disabled={!canEdit}
              onClick={() => {
                patch({ draft: true });
                toast('草稿已保留在本次演示中');
              }}
            >
              {data.draft ? '已存草稿' : '存草稿'}
            </B>
            {!handed && <small>交還後可自行編輯</small>}
          </footer>
        </>
      )}
    </div>
  );
  return (
    <>
      {controls}
      {createPortal(
        <>
          <B
            className="ui-btn ui-btn--sm ui-btn--ghost ui-btn--icon m-launch"
            aria-label={open ? '收起瀏覽器' : '開啟瀏覽器'}
            title={open ? '收起瀏覽器' : '開啟瀏覽器'}
            aria-pressed={open}
            onClick={() => toggle('browser')}
          >
            <Globe />
          </B>
          <B
            className="ui-btn ui-btn--sm ui-btn--ghost ui-btn--icon m-launch"
            aria-label="AI 側邊欄"
            aria-pressed={panel === 'ai'}
            onClick={() => toggle('ai')}
          >
            <Glyph name="sideRight" />
          </B>
        </>,
        entry,
      )}
      <Resizable
        className={'m-split ' + (open ? 'expanded' : 'closed') + (large ? ' enlarged' : '')}
      >
        <ResizablePanel defaultSize={56} minSize="360px" className="m-left">
          <div className="m-existing" ref={attach} />
        </ResizablePanel>
        <ResizableHandle className="m-handle" aria-label="調整瀏覽器寬度" />
        <ResizablePanel defaultSize={44} minSize="420px" className="m-right">
          <aside className="m-app" aria-label="瀏覽器側欄">
            <div className="m-browsertop">
              <Globe />
              <strong>瀏覽器</strong>
              <span className="m-grow" />
              <B aria-label="新分頁" title="新分頁" onClick={() => navigate(null)}>
                <Glyph name="plus" />
              </B>
              <B
                aria-label={large ? '恢復大小' : '展寬瀏覽器'}
                title={large ? '恢復大小' : '展寬瀏覽器'}
                onClick={() => expand(!large)}
              >
                <Glyph name="maximize" />
              </B>
              <B aria-label="關閉瀏覽器" title="關閉瀏覽器" onClick={() => toggle('browser')}>
                <Glyph name="close" />
              </B>
            </div>
            <div className="m-location">
              <B
                aria-label="上一頁"
                disabled={!history.length}
                onClick={() => navigate(history.at(-1), 'back')}
              >
                <Glyph name="chevronLeft" />
              </B>
              <B
                aria-label="下一頁"
                disabled={!future.length}
                onClick={() => navigate(future.at(-1), 'forward')}
              >
                <Glyph name="chevronRight" />
              </B>
              <B
                aria-label="重新載入"
                onClick={() => {
                  if (running) stop();
                  setAddress(null);
                  toast('已重新載入本機示例');
                }}
              >
                <Glyph name="refresh" size={14} />
              </B>
              <form onSubmit={search}>
                <Glyph name={home ? 'search' : 'lock'} size={13} />
                <Input
                  aria-label="網址列"
                  placeholder="輸入平台名稱或網址"
                  value={address ?? (home ? '' : site.host)}
                  onFocus={(e) => e.target.select()}
                  onValueChange={setAddress}
                  onBlur={() => setAddress(null)}
                />
              </form>
              <B title="返回瀏覽器首頁" aria-label="返回瀏覽器首頁" onClick={() => navigate(null)}>
                <Glyph name="grid" />
              </B>
            </div>
            {home ? (
              <div className="m-home">
                <form onSubmit={search}>
                  <Glyph name="search" />
                  <Input
                    aria-label="搜尋平台"
                    value={address ?? ''}
                    onValueChange={setAddress}
                    placeholder="搜尋平台或輸入網址"
                  />
                  <B aria-label="前往" type="submit">
                    <Glyph name="chevronRight" />
                  </B>
                </form>
                <div className="m-favs">
                  {['wx', 'xhs', 'dy'].map((p) => (
                    <B key={p} onClick={() => visit(p)}>
                      <span className="m-tile">
                        <Glyph name={sites[p].icon} size={36} platform />
                      </span>
                      {sites[p].name}
                    </B>
                  ))}
                </div>
                <div className="m-recent">
                  <strong>{recent.length ? '最近開啟' : '創作後台'}</strong>
                  {[...new Set([...recent, 'xhs', 'wx', 'dy'])].map((p) => (
                    <B key={p} onClick={() => visit(p)}>
                      <Glyph name={sites[p].icon} platform />
                      <span>{sites[p].brand}</span>
                      <small>{sites[p].host}</small>
                      <Glyph name="chevronRight" size={14} />
                    </B>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div className="m-toolbar">
                  <B
                    aria-label="查看本次上傳"
                    title="核對目前作品與帳號"
                    className="m-btn m-source"
                    onClick={() => show('pack')}
                  >
                    <Glyph name="doc" size={15} />
                    <span>{running ? stepLabel : handed ? '本次上傳' : '使用目前作品'}</span>
                    <Glyph name="chevronDown" size={12} />
                  </B>
                  {!running && !handed && <span className="m-count">{note}</span>}
                  <span className="m-grow" />
                  {article && phase === 'ready' && (
                    <B className="m-btn" onClick={() => show('draft')}>
                      傳到草稿箱
                    </B>
                  )}
                  {handed ? (
                    <span className="m-ok">
                      <Glyph name="checkCircle" />
                      {details[0]}
                      {phase !== 'demo' ? ' · 尚未發布' : ''}
                    </span>
                  ) : (
                    <>
                      {!running &&
                        !['login', 'wrong', 'manualOnly', 'saved', 'empty', 'conflict'].includes(
                          phase,
                        ) && (
                          <B className="m-btn minor" onClick={stop}>
                            我來操作
                          </B>
                        )}
                      <B
                        className={'m-btn primary ' + (running ? 'stop' : '')}
                        disabled={phase === 'ready' && (!sourceTitle.trim() || !sourceText.trim())}
                        onClick={mainAction}
                      >
                        {running ? (
                          <>
                            <i />
                            停止並接手
                          </>
                        ) : (
                          actions[phase] || (
                            <>
                              <Glyph name="upload" size={15} />
                              填寫並上傳
                            </>
                          )
                        )}
                      </B>
                    </>
                  )}
                </div>
                {actions[phase] && (
                  <div className="m-notice">
                    <b>{details[0]}</b>　{details[1]}
                  </div>
                )}
                {!sourceTitle.trim() || !sourceText.trim() ? (
                  <div className="m-notice">請先補齊原稿的標題與正文。</div>
                ) : null}
                {web}
              </>
            )}
          </aside>
        </ResizablePanel>
      </Resizable>
      {overlay && (
        <Overlay
          title={
            typeof overlay === 'number'
              ? '素材 ' + overlay
              : {
                  stage: '工作階段',
                  pack: '上傳清單',
                  retry: '核對已收到的素材',
                  draft: '傳到公眾號草稿箱',
                  confirm: '模擬' + site.action,
                }[overlay]
          }
          detail={
            overlay === 'draft'
              ? `${person} · ${workTitle}。只建立草稿，請自行開啟後發表。`
              : overlay === 'retry'
                ? '請核對網頁。已收到的素材不會重傳。'
                : overlay === 'confirm'
                  ? '這是本機示範，不會連線或公開作品。'
                  : overlay === 'pack'
                    ? `${site.name} · ${activeAccount} · ${note}`
                    : note
          }
          close={() => show('')}
        >
          {typeof overlay === 'number' ? (
            <img className="m-zoom" src={media[overlay - 1]} alt="素材大圖" />
          ) : overlay === 'pack' ? (
            pack
          ) : overlay === 'stage' ? (
            <div className="m-actions">
              <a href="../ai/mac.html?stage=create&work=image">前往原創作原型</a>
              <a href="../ai/mac.html?stage=adapt&work=image">前往適配原型</a>
              <DialogClose className="m-btn primary">留在創作</DialogClose>
            </div>
          ) : (
            <div className="m-actions">
              <B className="m-btn" onClick={() => show('')}>
                取消
              </B>
              {overlay === 'retry' && (
                <B
                  className="m-btn"
                  onClick={() => {
                    patch({
                      phase: 'running',
                      step: Math.min(done + 1, max),
                      count: Math.min(done + 1, max),
                    });
                    show('');
                  }}
                >
                  平台已收到
                </B>
              )}
              <B
                className="m-btn primary"
                onClick={() => {
                  show('');
                  if (overlay === 'draft') patch({ phase: 'sending' });
                  else if (overlay === 'retry')
                    patch({ phase: 'running', step: done, count: done });
                  else patch({ phase: 'demo' });
                }}
              >
                {overlay === 'draft'
                  ? '建立草稿'
                  : overlay === 'retry'
                    ? '確認缺少，繼續上傳'
                    : '確認模擬' + site.action}
              </B>
            </div>
          )}
        </Overlay>
      )}
    </>
  );
}
createRoot(mount).render(<App />);
