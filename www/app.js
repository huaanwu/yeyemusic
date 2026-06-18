// 爷爷音乐盒 - Capacitor 纯前端版
// 直接调用B站API搜索，下载音频到手机本地

let currentResults = [];
const SAVE_DIR = '爷爷音乐盒';

// 初始化
document.addEventListener('DOMContentLoaded', () => {
  init();
  showStatus('就绪 - 输入歌名开始搜索', 'info');
});

function init() {
  // 回车搜索
  document.getElementById('searchInput').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') doSearch();
  });
}

// 检查插件是否可用
function getPlugins() {
  const cap = window.Capacitor;
  if (!cap) {
    throw new Error('Capacitor 未加载，请通过APP打开本页面');
  }
  // Capacitor 6: Http 在全局 CapacitorHttp 上，Filesystem 在 Plugins 上
  const Http = cap.CapacitorHttp || (cap.Plugins && cap.Plugins.Http);
  const Filesystem = cap.Plugins && cap.Plugins.Filesystem;
  if (!Http) {
    throw new Error('Http 插件未就绪');
  }
  if (!Filesystem) {
    throw new Error('Filesystem 插件未就绪');
  }
  return { Http, Filesystem };
}

// 搜索
async function doSearch() {
  const keyword = document.getElementById('searchInput').value.trim();
  if (!keyword) {
    showStatus('请输入歌名', 'warning');
    return;
  }

  showStatus(`正在搜索: ${keyword}...`, 'info');
  setProgress(30);
  document.getElementById('searchInput').disabled = true;

  try {
    const results = await searchBilibili(keyword);
    setProgress(100);
    document.getElementById('searchInput').disabled = false;

    if (results.length === 0) {
      showStatus('未找到歌曲，换个关键词试试', 'warning');
      showEmpty();
    } else {
      showStatus(`找到 ${results.length} 首歌曲`, 'success');
      currentResults = results;
      renderSongs(results);
    }
  } catch (e) {
    document.getElementById('searchInput').disabled = false;
    setProgress(0);
    showStatus('搜索出错: ' + e.message, 'error');
    console.error(e);
  }
}

// 搜索B站
async function searchBilibili(keyword) {
  const { Http } = getPlugins();

  const resp = await Http.get({
    url: 'https://api.bilibili.com/x/web-interface/search/type',
    params: {
      keyword: keyword,
      search_type: 'video',
      page: 1,
      pagesize: 10,
      order: 'click'
    },
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Referer': 'https://search.bilibili.com/',
      'Accept': 'application/json'
    }
  });

  const data = parseResponse(resp);
  if (data.code !== 0) {
    throw new Error(data.message || '搜索失败');
  }
  if (!data.data || !Array.isArray(data.data.result)) {
    return [];
  }

  const list = [];
  const results = data.data.result.slice(0, 8);

  for (const item of results) {
    const title = stripHtml(item.title || '');
    const bvid = item.bvid;
    if (!bvid) continue;

    // 过滤非音乐内容
    const t = title.toLowerCase();
    const exclude = ['梗百科','游戏','攻略','解说','测评','开箱','教程','剪辑','鬼畜','挑战','vs','faker','主播','直播'];
    if (exclude.some(x => t.includes(x))) continue;

    list.push({
      title: title,
      artist: item.author || '未知UP主',
      bvid: bvid,
      duration: item.duration || '未知'
    });
  }

  return list;
}

// 下载
async function doDownload(index) {
  const song = currentResults[index];
  if (!song) return;

  showStatus(`正在准备: ${song.title}...`, 'info');
  setProgress(10);

  try {
    // 1. 获取视频信息（cid）
    setProgress(25);
    const cid = await getCid(song.bvid);

    // 2. 获取音频URL
    setProgress(45);
    const audioUrl = await getAudioUrl(song.bvid, cid);

    // 3. 确保目录存在
    setProgress(60);
    await ensureDir();

    // 4. 下载文件
    setProgress(70);
    const safeName = sanitizeFilename(song.title);
    const fileName = `${safeName}.m4a`;

    const { Http } = getPlugins();
    const downloadResult = await Http.downloadFile({
      url: audioUrl,
      filePath: `${SAVE_DIR}/${fileName}`,
      fileDirectory: 'DOCUMENTS',
      headers: {
        'Referer': 'https://www.bilibili.com',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });

    setProgress(100);
    showStatus(`✅ 已下载: ${fileName}`, 'success');
    console.log('下载结果:', downloadResult);
  } catch (e) {
    setProgress(0);
    showStatus('下载失败: ' + e.message, 'error');
    console.error(e);
  }
}

// 获取CID
async function getCid(bvid) {
  const { Http } = getPlugins();
  const resp = await Http.get({
    url: `https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`,
    headers: {
      'User-Agent': 'Mozilla/5.0',
      'Referer': 'https://www.bilibili.com',
      'Accept': 'application/json'
    }
  });

  const data = parseResponse(resp);
  if (data.code !== 0 || !data.data || !data.data.cid) {
    throw new Error('获取视频信息失败');
  }
  return data.data.cid;
}

// 获取音频URL
async function getAudioUrl(bvid, cid) {
  const { Http } = getPlugins();
  const resp = await Http.get({
    url: `https://api.bilibili.com/x/player/playurl?bvid=${bvid}&cid=${cid}&qn=80&fnver=0&fnval=16&fourk=1`,
    headers: {
      'User-Agent': 'Mozilla/5.0',
      'Referer': 'https://www.bilibili.com',
      'Accept': 'application/json'
    }
  });

  const data = parseResponse(resp);
  if (data.code !== 0) {
    throw new Error('获取播放地址失败: ' + (data.message || ''));
  }
  if (!data.data) {
    throw new Error('没有可用音频数据');
  }

  // dash 音频
  const dash = data.data.dash;
  if (dash && Array.isArray(dash.audio) && dash.audio.length > 0) {
    return dash.audio[0].baseUrl || dash.audio[0].base_url || '';
  }

  // 备用 durl
  const durl = data.data.durl;
  if (durl && Array.isArray(durl) && durl.length > 0) {
    return durl[0].url || '';
  }

  throw new Error('没有可用音频');
}

// 确保目录存在
async function ensureDir() {
  const { Filesystem } = getPlugins();
  try {
    await Filesystem.mkdir({
      path: SAVE_DIR,
      directory: 'DOCUMENTS',
      recursive: true
    });
  } catch (e) {
    // 目录可能已存在，忽略
  }
}

// 解析响应
function parseResponse(resp) {
  if (typeof resp.data === 'string') {
    return JSON.parse(resp.data);
  }
  return resp.data || {};
}

// 清理HTML标签
function stripHtml(html) {
  return html.replace(/<[^>]+>/g, '');
}

// 文件名清理
function sanitizeFilename(name) {
  return name.replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, ' ').trim().substring(0, 50);
}

// 渲染歌曲列表
function renderSongs(songs) {
  const list = document.getElementById('songList');
  const items = document.getElementById('songItems');
  const empty = document.getElementById('emptyState');
  const count = document.getElementById('resultCount');

  if (songs.length === 0) {
    list.style.display = 'none';
    empty.style.display = 'block';
    return;
  }

  list.style.display = 'block';
  empty.style.display = 'none';
  count.textContent = `找到 ${songs.length} 首歌曲`;

  items.innerHTML = songs.map((song, i) => `
    <div class="song-item">
      <div class="song-info">
        <div class="song-title">${escapeHtml(song.title)}</div>
        <div class="song-meta">${escapeHtml(song.artist)} | 时长: ${song.duration}</div>
      </div>
      <button class="btn btn-download" onclick="doDownload(${i})">下载</button>
    </div>
  `).join('');
}

function showEmpty() {
  document.getElementById('songList').style.display = 'none';
  document.getElementById('emptyState').style.display = 'block';
}

function showStatus(text, type) {
  const status = document.getElementById('status');
  status.textContent = text;
  const colors = {
    info: '#3498db',
    success: '#27ae60',
    warning: '#f39c12',
    error: '#e74c3c'
  };
  status.style.color = colors[type] || '#666';
}

function setProgress(percent) {
  const bar = document.getElementById('progressBar');
  const fill = document.getElementById('progressFill');
  if (percent > 0) {
    bar.classList.add('active');
    fill.style.width = percent + '%';
  } else {
    bar.classList.remove('active');
    fill.style.width = '0%';
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}
