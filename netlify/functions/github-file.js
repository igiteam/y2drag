const crypto = require('crypto');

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

function generateUniqueItemId() {
  const rand = crypto.randomBytes(4).toString('hex');
  return `${Date.now().toString(36)}-${rand}`;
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

async function fileExistsOnGitHub(itemId, token) {
  const encodedPath = `${GH_BASE_DIR}/${encodeURIComponent(`${itemId}.json`)}`;
  const checkUrl = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/contents/${encodedPath}?_=${Date.now()}`;
  const res = await fetch(checkUrl, {
    cache: 'no-store',
    headers: buildHeaders(token)
  });

  if (res.status === 404) {
    return { exists: false };
  }
  if (res.ok) {
    return { exists: true };
  }
  const errData = await res.json().catch(() => ({}));
  throw new Error(errData.message || `GitHub ${res.status}`);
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

    const encodedPath = `${GH_BASE_DIR}/${encodeURIComponent(`${itemId}.json`)}`;
    const ghUrl = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/contents/${encodedPath}?_=${Date.now()}`;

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

    try {
      let chosenId = '';
      for (let attempt = 0; attempt < 8; attempt++) {
        const candidate = generateUniqueItemId();
        const check = await fileExistsOnGitHub(candidate, token);
        if (!check.exists) {
          chosenId = candidate;
          break;
        }
      }

      if (!chosenId) {
        return {
          statusCode: 409,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ error: 'Could not allocate a unique item_id' })
        };
      }

      const repoPath = `${GH_BASE_DIR}/${chosenId}.json`;
      const ghUrl = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/contents/${GH_BASE_DIR}/${encodeURIComponent(`${chosenId}.json`)}`;
      const serialized = JSON.stringify(payload.data || { items: [] }, null, 2);

      // Intentionally omit `sha` so GitHub rejects any accidental overwrite of an existing file
      const putBody = {
        message: `Create ${repoPath} via y2drag`,
        content: Buffer.from(serialized, 'utf8').toString('base64')
      };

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
          itemId: chosenId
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
