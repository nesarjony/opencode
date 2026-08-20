import { expect, test, type Page, type Route } from "@playwright/test"
import { mockOpenCodeServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/OpenCode/BoardSubagentNavigation"
const projectID = "proj_board_subagent_navigation"
const boardID = "brd_subagent_navigation"
const parentID = "ses_subagent_parent"
const childID = "ses_subagent_child"
const siblingID = "ses_subagent_sibling"
const parentTitle = "Parent session"
const childTitle = "Subagent child session"
const siblingTitle = "Sibling subagent session"
const server = `http://${process.env.PLAYWRIGHT_SERVER_HOST ?? "127.0.0.1"}:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`

test.use({ viewport: { width: 1440, height: 900 } })

test("hydrates a cold Board subagent before mounting its session UI", async ({ page }) => {
  const lineage = Promise.withResolvers<void>()
  await setup(page, true)
  await page.route("**/*", async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === `/board/${boardID}/session/${childID}`) return json(route, childSession())
    if (path === `/board/${boardID}/session/${childID}/workspace`) return json(route, {})
    if (path === `/board/${boardID}/workspace`) return json(route, [])
    if (path === `/session/${parentID}`) return json(route, session(parentID, parentTitle, 1700000000000))
    if (path !== `/session/${childID}`) return route.fallback()
    await lineage.promise
    return json(route, childSession())
  })

  const requested = page.waitForRequest((request) => new URL(request.url()).pathname === `/session/${childID}`)
  await page.goto(`/boards/${boardID}/sessions/${childID}`)
  await requested

  await expect(page.getByLabel("Opening session")).toBeVisible()
  await expect(page.getByRole("heading", { name: childTitle })).toHaveCount(0)

  lineage.resolve()
  await expectSessionTitle(page, childTitle)
  await expect(page.getByLabel("Opening session")).toHaveCount(0)
})

test("keeps the root subagent tree visible while browsing a Board child", async ({ page }) => {
  await setup(page)
  await page.route("**/*", async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === `/board/${boardID}/session/${childID}`) return json(route, childSession())
    if (path === `/board/${boardID}/session/${siblingID}`) return json(route, siblingSession())
    if (path === `/board/${boardID}/session/${childID}/workspace`) return json(route, {})
    if (path === `/board/${boardID}/session/${siblingID}/workspace`) return json(route, {})
    if (path === `/board/${boardID}/workspace`) return json(route, [])
    return route.fallback()
  })

  await page.goto(`/boards/${boardID}/sessions/${childID}`)
  await expectSessionTitle(page, childTitle)

  const rail = page.locator('[data-slot="subagent-rail"]')
  await expect(rail).toHaveAttribute("data-expanded", "")
  await expect(rail.locator('[data-slot="subagent-row"]')).toHaveCount(2)
  await expect(rail.locator('[data-slot="subagent-row"][data-active]')).toContainText(childTitle)
  await expect(page.locator('[data-slot="subagent-breadcrumb"]')).toContainText(parentTitle)
  await expect(page.locator('[data-slot="subagent-footer"]')).toBeVisible()
  await expect(page.getByRole("textbox", { name: "Prompt" })).toHaveCount(0)

  await rail.locator('[data-slot="subagent-row-body"]', { hasText: siblingTitle }).click()
  await expect(page).toHaveURL(new RegExp(`/boards/${boardID}/sessions/${siblingID}$`))
  await expectSessionTitle(page, siblingTitle)
  await expect(rail.locator('[data-slot="subagent-row"][data-active]')).toContainText(siblingTitle)
})

async function setup(page: Page, cold = false) {
  await mockOpenCodeServer(page, {
    directory,
    project: {
      id: projectID,
      worktree: directory,
      vcs: "git",
      name: "board-subagent-navigation",
      time: { created: 1700000000000, updated: 1700000000000 },
      sandboxes: [],
    },
    provider: {
      all: [{ id: "opencode", name: "OpenCode", models: {} }],
      connected: ["opencode"],
      default: { providerID: "opencode", modelID: "mock-model" },
    },
    sessions: [session(parentID, parentTitle, 1700000000000), childSession(), siblingSession()],
    pageMessages: () => ({ items: [] }),
  })
  if (cold)
    await page.route(
      (url) => url.pathname === "/session" && url.port === (process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"),
      (route) => json(route, [session(parentID, parentTitle, 1700000000000)]),
    )
  await page.addInitScript(
    ({ directory, server }) => {
      localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
      localStorage.setItem("opencode.settings.dat:defaultServerUrl", server)
      localStorage.setItem(
        "opencode.global.dat:server",
        JSON.stringify({
          list: [server],
          projects: { local: [{ worktree: directory, expanded: true }] },
          lastProject: { local: directory },
        }),
      )
    },
    { directory, server },
  )
}

function session(id: string, title: string, created: number, extra?: Record<string, unknown>) {
  return {
    id,
    slug: id,
    projectID,
    directory,
    title,
    version: "dev",
    time: { created, updated: created },
    ...extra,
  }
}

function childSession() {
  return session(childID, childTitle, 1700000001000, { parentID })
}

function siblingSession() {
  return session(siblingID, siblingTitle, 1700000002000, { parentID })
}

function json(route: Route, body: unknown) {
  return route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
}
