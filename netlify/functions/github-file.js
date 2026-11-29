const GH_OWNER = 'igiteam';
const GH_REPO = 'y2drag';
const GH_BASE_DIR = 'files';

function sanitizeItemId(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/\.json$/i, '')
    .replace(/^\/+|\/+$/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '-');
}

function buildHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'y2drag-netlify-function'
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

exports.handler = async (event) => {
  const method = event.httpMethod;
  const token = (process.env.GITHUB_TOKEN || '').trim();

  if (method === 'GET') {
    const itemId = sanitizeItemId((event.queryStringParameters && event.queryStringParameters.item_id) || '');
    if (!itemId) {
      return {
        statusCode: 400,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Missing item_id' })
      };
    }

    const repoPath = `${GH_BASE_DIR}/${encodeURIComponent(itemId)}.json`;
    const ghUrl = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/contents/${repoPath}?_=${Date.now()}`;

    try {
      const res = await fetch(ghUrl, {
        cache: 'no-store',
        headers: buildHeaders(token)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          statusCode: res.status,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ error: data.message || `GitHub ${res.status}` })
        };
      }

      const contentBase64 = (data.content || '').replace(/\n/g, '');
      const decodedJson = Buffer.from(contentBase64, 'base64').toString('utf8');

      return {
        statusCode: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store'
        },
        body: JSON.stringify({
          itemId,
          sha: data.sha || null,
          data: JSON.parse(decodedJson)
        })
      };
    } catch (err) {
      return {
        statusCode: 500,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: err.message || 'Failed to load file from GitHub' })
      };
    }
  }

  if (method === 'POST') {
    if (!token) {
      return {
        statusCode: 500,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'GITHUB_TOKEN environment variable is not set on Netlify' })
      };
    }

    let payload;
    try {
      payload = JSON.parse(event.body || '{}');
    } catch {
      return {
        statusCode: 400,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Invalid JSON body' })
      };
    }

    const itemId = sanitizeItemId(payload.item_id || '');
    if (!itemId) {
      return {
        statusCode: 400,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Invalid item_id' })
      };
    }

    const repoPath = `${GH_BASE_DIR}/${itemId}.json`;
    const ghUrl = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/contents/${encodeURIComponent(`${GH_BASE_DIR}/${itemId}.json`)}`;

    try {
      let sha = payload.sha || null;
      const existingRes = await fetch(`${ghUrl}?_=${Date.now()}`, {
        cache: 'no-store',
        headers: buildHeaders(token)
      });
      if (existingRes.ok) {
        const existingData = await existingRes.json();
        sha = existingData.sha || sha;
      }

      const serialized = JSON.stringify(payload.data || { items: [] }, null, 2);
      const putBody = {
        message: `Update ${repoPath} via y2drag`,
        content: Buffer.from(serialized, 'utf8').toString('base64')
      };
      if (sha) putBody.sha = sha;

      const putRes = await fetch(ghUrl, {
        method: 'PUT',
        cache: 'no-store',
        headers: {
          ...buildHeaders(token),
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(putBody)
      });

      const putData = await putRes.json().catch(() => ({}));
      if (!putRes.ok) {
        return {
          statusCode: putRes.status,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ error: putData.message || `GitHub ${putRes.status}` })
        };
      }

      return {
        statusCode: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store'
        },
        body: JSON.stringify({
          itemId,
          sha: putData.content && putData.content.sha ? putData.content.sha : sha
        })
      };
    } catch (err) {
      return {
        statusCode: 500,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: err.message || 'Failed to save file to GitHub' })
      };
    }
  }

  return {
    statusCode: 405,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ error: 'Method not allowed' })
  };
};
