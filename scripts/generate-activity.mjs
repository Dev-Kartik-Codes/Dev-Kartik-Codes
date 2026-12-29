import fs from 'node:fs';
import path from 'node:path';

const LOGIN = process.env.GITHUB_USER || 'Dev-Kartik-Codes';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const LEVEL_INDEX = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};

const THEMES = {
  dark: {
    bg: '#0b0e14',
    surface: '#11161f',
    border: '#252c37',
    ink: '#f0f6fc',
    muted: '#8b949e',
    subtle: '#7d8590',
    track: '#1f2630',
    levels: ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353'],
    cellBorder: 'rgba(240,246,252,0.05)',
  },
  light: {
    bg: '#f8fafc',
    surface: '#ffffff',
    border: '#d0d7de',
    ink: '#111827',
    muted: '#59636e',
    subtle: '#656d76',
    track: '#eaeef2',
    levels: ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39'],
    cellBorder: 'rgba(31,35,40,0.06)',
  },
};

const QUERY = `
  query($login: String!) {
    user(login: $login) {
      contributionsCollection {
        totalCommitContributions
        totalPullRequestContributions
        totalRepositoryContributions
        restrictedContributionsCount
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
              contributionLevel
            }
          }
        }
      }
      repositories(first: 100, privacy: PUBLIC, ownerAffiliations: OWNER) {
        nodes {
          isFork
          languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
            edges {
              size
              node { name color }
            }
          }
        }
      }
    }
  }
`;

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function fetchData() {
  const fromIdx = process.argv.indexOf('--from-file');
  if (fromIdx !== -1 && process.argv[fromIdx + 1]) {
    const raw = JSON.parse(fs.readFileSync(process.argv[fromIdx + 1], 'utf8'));
    return raw.data.user;
  }

  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (!token) {
    throw new Error('Missing GH_TOKEN or GITHUB_TOKEN environment variable (or pass --from-file <json>).');
  }

  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'dev-kartik-codes-activity-svg',
    },
    body: JSON.stringify({ query: QUERY, variables: { login: LOGIN } }),
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL failed: HTTP ${res.status}`);
  }
  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }
  return json.data.user;
}

function aggregateLanguages(repos) {
  const map = new Map();
  for (const repo of repos) {
    if (repo.isFork) continue;
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node.name;
      const color = edge.node.color || '#8b949e';
      const cur = map.get(name) || { name, color, bytes: 0 };
      cur.bytes += edge.size;
      map.set(name, cur);
    }
  }
  const total = [...map.values()].reduce((a, b) => a + b.bytes, 0) || 1;
  return [...map.values()]
    .sort((a, b) => b.bytes - a.bytes)
    .map((l) => ({ ...l, pct: (l.bytes / total) * 100 }));
}

function renderSvg(user, themeName, summaryOverride) {
  const t = THEMES[themeName];
  const cal = user.contributionsCollection.contributionCalendar;
  const weeks = cal.weeks.slice(-53);
  const activeDays = weeks.flatMap((w) => w.contributionDays).filter((d) => d.contributionCount > 0).length;
  const langs = aggregateLanguages(user.repositories.nodes);

  // Latest month summary from calendar
  const allDays = weeks.flatMap((w) => w.contributionDays);
  const latestDate = allDays[allDays.length - 1]?.date || '';
  const latestYM = latestDate.slice(0, 7);
  const latestMonthIdx = Number(latestYM.slice(5, 7)) - 1;
  const latestMonthName = FULL_MONTHS[latestMonthIdx] || 'This month';
  const latestMonthYear = latestYM.slice(0, 4);
  const latestMonthContribs = allDays
    .filter((d) => d.date.startsWith(latestYM))
    .reduce((sum, d) => sum + d.contributionCount, 0);

  const summaryLine =
    summaryOverride ||
    `${latestMonthName} ${latestMonthYear}: ${latestMonthContribs} contributions · ${user.contributionsCollection.totalPullRequestContributions} pull requests (past year)`;

  // Layout geometry: 860px wide, 53 columns filled symmetrically
  const W = 860;
  const H = 258;
  const padX = 24;
  const gridX = padX + 24; // weekday label rail
  const cell = 12;
  const gap = 3;
  const gridY = 74;

  // Month labels
  let lastMonth = -1;
  const monthLabels = [];
  weeks.forEach((week, wi) => {
    const first = week.contributionDays[0]?.date;
    if (!first) return;
    const m = Number(first.slice(5, 7)) - 1;
    if (m !== lastMonth && wi > 0 && wi < weeks.length - 1) {
      monthLabels.push(`<text x="${gridX + wi * (cell + gap)}" y="${gridY - 9}" fill="${t.muted}" font-size="11">${MONTHS[m]}</text>`);
      lastMonth = m;
    } else if (wi === 0) {
      lastMonth = m;
    }
  });

  // Heatmap cells
  const rects = [];
  weeks.forEach((week, wi) => {
    const x = gridX + wi * (cell + gap);
    week.contributionDays.forEach((day, di) => {
      const y = gridY + di * (cell + gap);
      const lvl = LEVEL_INDEX[day.contributionLevel] ?? 0;
      const strokeAttr = lvl === 0 ? ` stroke="${t.cellBorder}" stroke-width="0.8"` : '';
      rects.push(`<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.5" fill="${t.levels[lvl]}"${strokeAttr}/>`);
    });
  });

  // Language stacked bar (x=24..836, width=812)
  const barX = padX;
  const barY = 202;
  const barW = W - padX * 2;
  let cursor = barX;
  const barSegs = langs.map((l) => {
    const w = Math.max(0, (l.pct / 100) * barW);
    const seg = `<rect x="${cursor.toFixed(1)}" y="${barY}" width="${w.toFixed(1)}" height="6" fill="${l.color}"/>`;
    cursor += w;
    return seg;
  });

  // Legend (up to 7 largest)
  const legendTop = langs.slice(0, 7);
  let lx = barX;
  const legendItems = legendTop.map((l) => {
    const label = `${l.name === 'TypeScript' ? 'TS' : l.name === 'JavaScript' ? 'JS' : l.name} ${l.pct.toFixed(1)}%`;
    const item = `<circle cx="${lx + 4}" cy="${barY + 23}" r="4" fill="${l.color}"/><text x="${lx + 13}" y="${barY + 27}" fill="${t.muted}" font-size="11.5">${escapeXml(label)}</text>`;
    lx += Math.round(label.length * 7.2 + 28);
    return item;
  });

  // Legend swatches for Less/More
  const swatchX = W - padX - 110;
  const swatches = t.levels
    .map((c, i) => `<rect x="${swatchX + 34 + i * 13}" y="18" width="10" height="10" rx="2" fill="${c}"${i === 0 ? ` stroke="${t.cellBorder}" stroke-width="0.8"` : ''}/>`)
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeXml(`${cal.totalContributions} contributions in the last year across ${activeDays} active days`)}">
  <rect width="${W}" height="${H}" rx="10" fill="${t.bg}"/>
  <rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="9.5" fill="none" stroke="${t.border}"/>

  <!-- Header -->
  <text x="${padX}" y="27" fill="${t.ink}" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, Helvetica, Arial, sans-serif" font-size="13" font-weight="600">${cal.totalContributions} contributions<tspan fill="${t.muted}" font-weight="400">  in the last year · ${activeDays} active days</tspan></text>
  <text x="${swatchX}" y="27" fill="${t.muted}" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, Helvetica, Arial, sans-serif" font-size="11">Less</text>
  ${swatches}
  <text x="${swatchX + 104}" y="27" fill="${t.muted}" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, Helvetica, Arial, sans-serif" font-size="11">More</text>
  <line x1="0" y1="42" x2="${W}" y2="42" stroke="${t.border}"/>

  <!-- Month & Weekday Labels -->
  <g font-family="-apple-system, BlinkMacSystemFont, Segoe UI, Helvetica, Arial, sans-serif">
    ${monthLabels.join('\n    ')}
    <text x="${padX + 14}" y="${gridY + 1 * (cell + gap) + 10}" text-anchor="end" fill="${t.muted}" font-size="10.5">M</text>
    <text x="${padX + 14}" y="${gridY + 3 * (cell + gap) + 10}" text-anchor="end" fill="${t.muted}" font-size="10.5">W</text>
    <text x="${padX + 14}" y="${gridY + 5 * (cell + gap) + 10}" text-anchor="end" fill="${t.muted}" font-size="10.5">F</text>
  </g>

  <!-- 53-week Contribution Cells -->
  ${rects.join('')}

  <!-- Footer Surface: Language Bar + Recent Summary -->
  <line x1="0" y1="189" x2="${W}" y2="189" stroke="${t.border}"/>
  <clipPath id="bar-clip-${themeName}">
    <rect x="${barX}" y="${barY}" width="${barW}" height="6" rx="3"/>
  </clipPath>
  <rect x="${barX}" y="${barY}" width="${barW}" height="6" rx="3" fill="${t.track}"/>
  <g clip-path="url(#bar-clip-${themeName})">
    ${barSegs.join('')}
  </g>
  <g font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace">
    ${legendItems.join('\n    ')}
    <text x="${W - padX}" y="${barY + 27}" text-anchor="end" fill="${t.subtle}" font-size="11.5">DSA primary: C++</text>
  </g>
  <text x="${padX}" y="246" fill="${t.subtle}" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, Helvetica, Arial, sans-serif" font-size="11">${escapeXml(summaryLine)}</text>
</svg>
`;
}

async function main() {
  const user = await fetchData();
  const outDir = path.resolve(process.cwd(), 'assets');
  fs.mkdirSync(outDir, { recursive: true });
  const summaryOverride = process.env.ACTIVITY_SUMMARY || '';

  for (const theme of ['dark', 'light']) {
    const svg = renderSvg(user, theme, summaryOverride);
    const outPath = path.join(outDir, `activity-${theme}.svg`);
    fs.writeFileSync(outPath, svg, 'utf8');
    console.log(`Wrote ${outPath} (${svg.length} bytes)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
