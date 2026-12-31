#!/usr/bin/env node
// 根据 GitHub 公共贡献数据生成最近 12 个月的 SVG 仪表盘。

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const USERNAME = process.env.PROFILE_USERNAME || "xuyao-wang";
const TOKEN = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT = path.resolve(SCRIPT_DIR, "..", "assets", "contributions.svg");
const DAY_MS = 86_400_000;

const QUERY = `
query($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            weekday
          }
        }
      }
      commitContributionsByRepository(maxRepositories: 20) {
        repository {
          nameWithOwner
          url
        }
        contributions {
          totalCount
        }
      }
    }
  }
}
`;

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

function parseIsoDate(value) {
  return new Date(`${value}T00:00:00Z`);
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

async function fetchContributions(start, end) {
  if (!TOKEN) {
    throw new Error("缺少 GH_TOKEN 或 GITHUB_TOKEN 环境变量");
  }

  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "xuyao-profile-dashboard",
    },
    body: JSON.stringify({
      query: QUERY,
      variables: {
        login: USERNAME,
        from: `${isoDate(start)}T00:00:00Z`,
        to: `${isoDate(end)}T23:59:59Z`,
      },
    }),
  });

  const result = await response.json();
  if (!response.ok) {
    throw new Error(`GitHub GraphQL 请求失败：HTTP ${response.status} ${JSON.stringify(result)}`);
  }
  if (result.errors) {
    throw new Error(`GitHub GraphQL 返回错误：${JSON.stringify(result.errors)}`);
  }
  return result.data.user.contributionsCollection;
}

function longestStreak(days) {
  let longest = 0;
  let current = 0;
  for (const [, count] of [...days.entries()].sort(([a], [b]) => a - b)) {
    if (count > 0) {
      current += 1;
      longest = Math.max(longest, current);
    } else {
      current = 0;
    }
  }
  return longest;
}

function levelFor(count, maximum) {
  if (count <= 0) return 0;
  if (maximum <= 1) return 1;
  return Math.min(4, 1 + Math.floor(((count - 1) * 3) / (maximum - 1)));
}

function renderSvg(days, repositories, start, end) {
  const counts = [...days.values()];
  const total = counts.reduce((sum, count) => sum + count, 0);
  const activeDays = counts.filter((count) => count > 0).length;
  const longest = longestStreak(days);
  const latest = [...days.entries()]
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => b - a)[0]?.[0];
  const latestIso = latest ? isoDate(latest) : null;
  const maximum = Math.max(0, ...counts);

  let topRepo = "No public repository contributions in this window";
  if (repositories.length > 0) {
    const top = [...repositories].sort(
      (a, b) => b.contributions.totalCount - a.contributions.totalCount,
    )[0];
    if (top.contributions.totalCount > 0) {
      let topName = top.repository.nameWithOwner;
      if (topName.length > 42) topName = `${topName.slice(0, 41)}…`;
      topRepo = `Most active public repo: ${topName} (${top.contributions.totalCount} commits)`;
    }
  }

  const gridStart = new Date(start.getTime() - start.getUTCDay() * DAY_MS);
  const heatX = 104;
  const heatY = 218;
  const cell = 14;
  const step = 18;
  const colors = ["#1a2538", "#0e4429", "#006d32", "#26a641", "#39d353"];

  const monthLabels = [];
  let cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  while (cursor <= end) {
    const labelDay = cursor < start ? start : cursor;
    const column = Math.floor((labelDay - gridStart) / (DAY_MS * 7));
    const labelX = heatX + column * step;
    if (monthLabels.length === 0 || labelX - monthLabels.at(-1).x >= 58) {
      monthLabels.push({
        x: labelX,
        label: cursor.toLocaleString("en-US", { month: "short", timeZone: "UTC" }),
      });
    }
    cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
  }

  const monthMarkup = monthLabels
    .map(
      ({ x, label }) =>
        `<text x="${x}" y="202" fill="#7e91aa" font-size="11" font-family="'Segoe UI', Arial, sans-serif">${escapeXml(label)}</text>`,
    )
    .join("\n");

  const dayMarkup = [
    [1, "Mon"],
    [3, "Wed"],
    [5, "Fri"],
  ]
    .map(
      ([row, label]) =>
        `<text x="84" y="${heatY + row * step + 11}" text-anchor="end" fill="#62758d" font-size="10" font-family="'Segoe UI', Arial, sans-serif">${label}</text>`,
    )
    .join("\n");

  const cells = [...days.entries()]
    .sort(([a], [b]) => a - b)
    .map(([day, count]) => {
      const column = Math.floor((day - gridStart) / (DAY_MS * 7));
      const row = day.getUTCDay();
      const x = heatX + column * step;
      const y = heatY + row * step;
      const color = colors[levelFor(count, maximum)];
      const title = `${isoDate(day)}: ${count} contribution${count === 1 ? "" : "s"}`;
      return `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="3" fill="${color}"><title>${escapeXml(title)}</title></rect>`;
    })
    .join("\n");

  const stats = [
    ["CONTRIBUTIONS", String(total)],
    ["ACTIVE DAYS", String(activeDays)],
    ["LONGEST STREAK", `${longest}d`],
    ["LATEST ACTIVITY", latestIso || "No activity"],
  ];
  const statMarkup = stats
    .map(([label, value], index) => {
      const x = 60 + index * 272;
      return [
        `<rect x="${x}" y="76" width="256" height="86" rx="16" fill="#101a2c" stroke="#22324d"/>`,
        `<text x="${x + 18}" y="102" fill="#7e91aa" font-size="11" font-weight="700" letter-spacing="1.1" font-family="'Segoe UI', Arial, sans-serif">${escapeXml(label)}</text>`,
        `<text x="${x + 18}" y="140" fill="#f0f6fc" font-size="27" font-weight="700" font-family="'Segoe UI', Arial, sans-serif">${escapeXml(value)}</text>`,
      ].join("");
    })
    .join("\n");

  const legendX = 936;
  const legendY = 410;
  const legendMarkup = [
    `<text x="${legendX}" y="${legendY + 11}" fill="#7e91aa" font-size="11" font-family="'Segoe UI', Arial, sans-serif">Less</text>`,
    ...colors.map(
      (color, index) =>
        `<rect x="${legendX + 36 + index * 18}" y="${legendY}" width="${cell}" height="${cell}" rx="3" fill="${color}"/>`,
    ),
    `<text x="${legendX + 132}" y="${legendY + 11}" fill="#7e91aa" font-size="11" font-family="'Segoe UI', Arial, sans-serif">More</text>`,
  ].join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="450" viewBox="0 0 1200 450" role="img" aria-labelledby="title desc">
  <title id="title">Recent GitHub contributions for ${escapeXml(USERNAME)}</title>
  <desc id="desc">${total} public contributions, ${activeDays} active days, longest streak ${longest} ${longest === 1 ? "day" : "days"}, latest activity ${escapeXml(latestIso || "none")}.</desc>
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#08111f"/>
      <stop offset="1" stop-color="#0d1b2d"/>
    </linearGradient>
    <radialGradient id="glow" cx="0" cy="0" r="1" gradientTransform="translate(1040 40) rotate(135) scale(300 230)">
      <stop offset="0" stop-color="#39d353" stop-opacity="0.16"/>
      <stop offset="1" stop-color="#39d353" stop-opacity="0"/>
    </radialGradient>
    <pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse">
      <path d="M28 0H0V28" fill="none" stroke="#7dd3fc" stroke-opacity="0.055" stroke-width="1"/>
    </pattern>
  </defs>

  <rect width="1200" height="450" rx="28" fill="url(#bg)"/>
  <rect width="1200" height="450" rx="28" fill="url(#grid)"/>
  <rect width="1200" height="450" rx="28" fill="url(#glow)"/>

  <text x="60" y="48" fill="#f0f6fc" font-size="22" font-weight="750" font-family="'Segoe UI', Arial, sans-serif">Contribution pulse</text>
  <text x="1140" y="48" text-anchor="end" fill="#7e91aa" font-size="12" font-weight="600" letter-spacing="1.2" font-family="'Segoe UI', Arial, sans-serif">LAST 12 MONTHS</text>

  ${statMarkup}

  ${monthMarkup}
  ${dayMarkup}
  ${cells}

  <line x1="60" y1="374" x2="1140" y2="374" stroke="#22324d"/>
  <text x="60" y="400" fill="#8da2b8" font-size="12" font-family="'Segoe UI', Arial, sans-serif">Updated ${isoDate(end)} · Public contributions from GitHub</text>
  <text x="60" y="424" fill="#62758d" font-size="12" font-family="'Segoe UI', Arial, sans-serif">${escapeXml(topRepo)}</text>
  ${legendMarkup}
</svg>
`;
}

async function main() {
  const now = new Date();
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end.getTime() - 364 * DAY_MS);
  const collection = await fetchContributions(start, end);

  const days = new Map();
  for (const week of collection.contributionCalendar.weeks) {
    for (const item of week.contributionDays) {
      const day = parseIsoDate(item.date);
      if (day >= start && day <= end) {
        days.set(day, Number(item.contributionCount));
      }
    }
  }

  const svg = renderSvg(
    days,
    collection.commitContributionsByRepository || [],
    start,
    end,
  );
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  fs.writeFileSync(OUTPUT, svg, "utf8");
  const total = [...days.values()].reduce((sum, count) => sum + count, 0);
  console.log(`已更新 ${OUTPUT}：${total} 次贡献，窗口 ${isoDate(start)} 至 ${isoDate(end)}`);
}

main().catch((error) => {
  console.error(`生成贡献仪表盘失败：${error.message}`);
  process.exitCode = 1;
});
