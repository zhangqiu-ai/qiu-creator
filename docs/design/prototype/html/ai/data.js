// QC-268: the made-up works the AI prototype runs on (synthetic), the platforms' limits as the app has them
// (packages/contracts/src/variants.ts) and what the pretend AI writes. Nothing is sent anywhere.
window.AX = (() => {
  const len = (s) => [...s].length;
  const NAME = {
    xiaohongshu: '小紅書',
    wechat_mp: '公眾號',
    douyin: '抖音',
    wechat_channels: '視頻號',
  };
  const LIMIT = {
    xiaohongshu: { title: 20, summary: null, tags: 10 },
    wechat_mp: { title: 64, summary: 120, tags: null },
    douyin: { title: 30, summary: 1000, tags: 5 },
    wechat_channels: { title: 16, summary: 1000, tags: null },
  };
  const RATIO = {
    xiaohongshu: [3, 4],
    wechat_mp: [2.35, 1],
    douyin: [3, 4],
    wechat_channels: [6, 7],
  };
  const fieldName = (f, p) =>
    ({ title: '標題', summary: p === 'wechat_mp' ? '摘要' : '描述', tags: '標籤', cover: '封面' })[
      f
    ];
  const fieldsOf = (p) =>
    LIMIT[p].summary === null ? ['title', 'tags', 'cover'] : ['title', 'summary', 'tags', 'cover'];

  const WORKS = {
    video: {
      kind: 'video',
      title: '阳台番茄全记录！从播种到第一批红果的过程',
      tags: ['阳台种菜', '番茄', '种植日记'],
      platforms: ['douyin', 'wechat_channels'],
      facts: '0:21 · 113 KB',
    },
    article: {
      kind: 'article',
      title: '阳台种番茄的第一个夏天，从播种到第一批红果子',
      tags: ['阳台种菜', '番茄'],
      platforms: ['xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels'],
      chars: 156,
    },
  };

  // What the AI writes, per work, platform and field; "換一個" takes the next one.
  const DESC = {
    long: '三月播种，六月底收到第一批红番茄。选矮生品种、早上七点前浇水、开花时用棉签授粉，朝南的小阳台也能种成。',
    short: '三月播种，六月底收到第一批红番茄。朝南的小阳台也能种成。',
    chat: '谁说小阳台种不出番茄？三月播种，六月底就收到第一批红果。浇水放在早上七点前，开花时用棉签点一点，剩下的交给太阳。你家阳台朝哪边？',
    jar: '从一颗种子到一罐番茄酱，记录阳台种番茄的一百天：育苗、移盆、授粉、采收，每一步都拍下来了。',
  };
  const GEN = {
    video: {
      wechat_channels: {
        title: [
          '从播种到红果，阳台番茄全记录',
          '朝南阳台种番茄，真的收到了',
          '一颗种子到一罐番茄酱',
        ],
        short: '阳台番茄收获记',
        summary: [DESC.long, DESC.jar, DESC.chat],
        tags: [['阳台种菜', '番茄', '种植日记', '小阳台改造', '自己种菜']],
        cover: [0, 3, 5],
      },
      douyin: {
        title: [
          '朝南阳台种番茄：三月播种，六月底红了第一批',
          '小阳台一百天，从一颗种子到一罐番茄酱',
        ],
        short: '小阳台种番茄的一百天',
        summary: [DESC.chat, DESC.long, DESC.jar],
        tags: [['阳台种菜', '番茄', '种植日记', '小阳台改造', '自己种菜']],
        cover: [0, 3, 5],
      },
    },
    article: {
      xiaohongshu: {
        title: ['阳台种番茄第一年，六月底收到红果', '小阳台种番茄，从播种到红果'],
        short: '小阳台种番茄成功了',
        tags: [['阳台种菜', '番茄', '小阳台改造', '新手种菜', '种植日记']],
        cover: [0],
      },
      wechat_mp: {
        title: ['阳台种番茄的第一个夏天：从三月播种到六月底的第一批红果'],
        short: '阳台种番茄的第一个夏天',
        summary: [
          '三月播种，六月底收到第一批红番茄：选种、授粉、浇水，朝南小阳台的完整记录。',
          DESC.long,
        ],
        tags: [['阳台种菜', '番茄', '城市园艺', '新手种菜']],
        cover: [0],
      },
      douyin: {
        title: ['朝南阳台种番茄：三月播种，六月底红了第一批'],
        short: '小阳台种番茄的一百天',
        summary: [DESC.chat, DESC.long],
        tags: [['阳台种菜', '番茄', '种植日记', '小阳台改造', '自己种菜']],
        cover: [0],
      },
      wechat_channels: {
        title: ['从播种到红果，阳台番茄全记录', '朝南阳台种番茄，真的收到了'],
        short: '阳台番茄收获记',
        summary: [DESC.long, DESC.chat],
        tags: [['阳台种菜', '番茄', '小阳台改造']],
        cover: [0],
      },
    },
  };
  /** The best the AI managed when it cannot get under the limit (a demo case). */
  const STILL = '从播种到第一批红果，阳台番茄全过程';

  const ANALYSIS = {
    summary:
      '视频记录了在朝南阳台种番茄的过程：三月播种、移盆、人工授粉，到六月底收获第一批红果，最后用自家番茄做了一罐番茄酱。',
    moments: [
      {
        t: '0:00',
        frame: 0,
        label: '第一批红果',
        desc: '阳台上成串转红的番茄。',
        why: '成串红果占满画面，一眼看得出是番茄丰收。',
      },
      {
        t: '0:07',
        frame: 3,
        label: '做成番茄酱',
        desc: '把番茄装进玻璃罐。',
        why: '玻璃罐和番茄同框，适合讲成品。',
      },
      {
        t: '0:14',
        frame: 5,
        label: '傍晚浇水后',
        desc: '傍晚的远景收尾。',
        why: '远景留白多，方便加标题字。',
      },
    ],
    titles: [
      '阳台也能种出满盆小番茄：从播种到收获全过程',
      '朝南阳台种番茄，第一批红果终于来了',
      '阳台番茄收获记',
    ],
    fitted: {
      wechat_channels: ['阳台种出满盆小番茄', '朝南阳台，第一批红果来了'],
      douyin: [],
    },
    descs: [DESC.long, DESC.jar],
  };
  return { len, NAME, LIMIT, RATIO, fieldName, fieldsOf, WORKS, GEN, STILL, ANALYSIS };
})();
