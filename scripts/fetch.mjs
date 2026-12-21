import fs from "node:fs";
import path from "node:path";

const configPath = path.resolve("config.json");
const config = fs.existsSync(configPath)
  ? JSON.parse(fs.readFileSync(configPath, "utf8"))
  : {};

const login = process.env.LOGIN || config.username;
const token = process.env.GITHUB_TOKEN;

if (!login || login === "YOUR_GITHUB_USERNAME") {
  console.error(
    "Error: Set LOGIN env var or update 'username' in config.json before fetching."
  );
  process.exit(1);
}

const query = `
query($login: String!, $cursor: String) {
  user(login: $login) {
    repositories(
      first: 100,
      after: $cursor,
      ownerAffiliations: OWNER,
      privacy: PUBLIC,
      isFork: false,
      orderBy: { field: CREATED_AT, direction: ASC }
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        name
        description
        url
        homepageUrl
        createdAt
        pushedAt
        isArchived
        stargazerCount
        forkCount
        primaryLanguage {
          name
          color
        }
        languages(first: 6, orderBy: { field: SIZE, direction: DESC }) {
          nodes {
            name
            color
          }
        }
        repositoryTopics(first: 10) {
          nodes {
            topic {
              name
            }
          }
        }
        defaultBranchRef {
          target {
            ... on Commit {
              history {
                totalCount
              }
            }
          }
        }
      }
    }
  }
}
`;

async function fetchAllRepos() {
  const allNodes = [];
  let cursor = null;
  let hasNextPage = true;

  while (hasNextPage) {
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "multiverse-tree-fetcher"
      },
      body: JSON.stringify({
        query,
        variables: { login, cursor }
      })
    });

    if (!res.ok) {
      throw new Error(`GitHub API HTTP ${res.status}: ${await res.text()}`);
    }

    const json = await res.json();
    if (json.errors) {
      throw new Error(`GitHub GraphQL errors: ${JSON.stringify(json.errors)}`);
    }

    const repoConn = json?.data?.user?.repositories;
    if (!repoConn) {
      throw new Error(`User '${login}' not found or no repository data returned.`);
    }

    allNodes.push(...repoConn.nodes);
    hasNextPage = repoConn.pageInfo.hasNextPage;
    cursor = repoConn.pageInfo.endCursor;
  }

  return allNodes;
}

async function fetchViaRest() {
  const allRepos = [];
  let page = 1;
  while (true) {
    const url = `https://api.github.com/users/${encodeURIComponent(login)}/repos?per_page=100&page=${page}&type=owner&sort=created&direction=asc`;
    const res = await fetch(url, {
      headers: { "User-Agent": "multiverse-tree-fetcher" }
    });
    if (!res.ok) {
      throw new Error(`GitHub REST API HTTP ${res.status}: ${await res.text()}`);
    }
    const batch = await res.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    allRepos.push(...batch.filter((r) => !r.fork));
    if (batch.length < 100) break;
    page++;
  }

  return allRepos.map((r) => ({
    name: r.name,
    description: r.description,
    url: r.html_url,
    homepageUrl: r.homepage,
    createdAt: r.created_at,
    pushedAt: r.pushed_at,
    isArchived: r.archived,
    stargazerCount: r.stargazers_count,
    forkCount: r.forks_count,
    primaryLanguage: r.language ? { name: r.language, color: null } : null,
    languages: {
      nodes: r.language ? [{ name: r.language, color: null }] : []
    },
    repositoryTopics: {
      nodes: (r.topics || []).map((t) => ({ topic: { name: t } }))
    },
    defaultBranchRef: {
      target: {
        history: {
          totalCount: Math.max(1, r.size > 0 ? Math.round(Math.sqrt(r.size)) : 1)
        }
      }
    }
  }));
}

const repos = token ? await fetchAllRepos() : await fetchViaRest();
if (!token) {
  console.log(
    "Note: GITHUB_TOKEN not set; used public REST API fallback (exact commit counts will populate in GitHub Actions)."
  );
}
fs.mkdirSync("data", { recursive: true });
fs.writeFileSync("data/repos.json", JSON.stringify(repos, null, 2));
console.log(`Fetched ${repos.length} public non-fork repositories for ${login}.`);
