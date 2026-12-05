import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, Outlet, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, BarChart3, ClipboardList, Landmark, BookOpen, CalendarRange, Clock, Compass, FileJson, FileText, GitBranch, GraduationCap, Layers, Library, Lightbulb, ListTree, Map as MapIcon, MessageSquare, MessageSquareText, Network, Newspaper, PanelLeftClose, PanelLeftOpen, Settings, ShieldAlert, Sparkles, Users, Hourglass } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { getProjectBySlug, getUserProjects, type ProjectMemberRole, type ProjectRow } from '@/lib/supabase/projects'
import { listMyPendingRequests } from '@/lib/supabase/members'
import { useSession } from '@/state/session'
import { hasRepositoryContent } from '@/lib/supabase/curriculum-repository'
import { groupsSettings, listGroupsWithMyMembership } from '@/lib/supabase/groups'
import {
  listDashboardViewAssignments,
  listDashboardViews,
  resolveViewerViews,
  type DashboardView,
  type DashboardViewAssignment,
} from '@/lib/supabase/dashboard-views'
import { EpistemicStatusBadge } from '@/components/epistemic-status-badge'
import { TosProgressBadge } from '@/components/tos-shared'
import { MaturityBadge } from '@/components/maturity-badge'
import { WorkingLanguagesTag } from '@/components/working-languages-tag'
import { ProjectNav, type ProjectNavItem } from '@/components/project-nav'
import { LpmSearchBar } from '@/components/lpm-search-bar'
import { ProjectIntroBanner } from '@/components/project-intro-banner'
import { StudentNav } from './student/student-nav'
import { ComparisonProvider } from './comparison/context'
import { getCurriculumConnectionsViewConfig, isJenaTemplate, isSandboxTemplate } from '@/lib/student-view-templates'
import { logStudentEvent } from '@/lib/supabase/student-work'
import { useTours } from '@/state/tours'
import { recordSpaceVisit } from '@/lib/visited-spaces'
import type { TourContext } from '@/lib/supabase/guided-tours'

export interface ProjectOutletContext {
  project: ProjectRow
  role: ProjectMemberRole
  slug: string
  supabase: ReturnType<typeof createClient>
  // Every project has exactly one home for its own content (guaranteed by
  // the on_project_created trigger) -- this used to be a user-visible
  // "branch" someone had to pick; now it's resolved automatically and never
  // shown, so a Project's Learning Goals/Analytics/Review tabs work the
  // moment you open the Project, with nothing extra to understand first.
  defaultBranchId: string
  // True when the viewer's currently-active Dashboard View (see
  // dashboard-views.ts) is a 'template' kind (today, only the Jena pilot's
  // German pages) -- drives which sidebar/pages render, same meaning this
  // flag has always had. Never true for an owner/maintainer's own real
  // session unless they've deliberately chosen to preview one, so an
  // instructor can never be accidentally locked into a simplified view.
  isStudentView: boolean
  // The active Dashboard View's own template_id when isStudentView is true,
  // else null -- lets a shared template page (e.g.
  // comparison/context.tsx) know which of several templates it's
  // rendering for, and lets StudentNav/this shell pick the right language's
  // chrome strings instead of always assuming German (the Jena pilot's own
  // language, hardcoded here before any other template existed).
  templateId: string | null
  // False until the project's views and their assignments have loaded. A page that
  // only makes sense inside one view waits for this before deciding it is in the
  // wrong view (comparison/context.tsx's ComparisonOnly does).
  viewsReady: boolean
}

// Dashboard Custom Views (migration 109): real feedback 63321a17 replaced
// the single, all-or-nothing "Preview as student" toggle with named,
// admin-managed views an owner assigns to a specific person, a Group, or a
// role/join-method class (dashboard-views.ts's resolveViewerViews does the
// actual matching). What's stored per-tab here is just the viewer's own
// CHOICE among the views they're allowed to see -- 'full' (explicitly
// opted out), a specific view id, or nothing yet (use whatever
// resolveViewerViews computes as their default/forced view).
function activeViewKey(slug: string) {
  return `openlpm:active_view:${slug}`
}

// Real feedback bbf55cf2 (2026-10-01): "make all sidebar menus adjustable
// and collapsible." Scoped to the device (localStorage) rather than the
// project or account -- this is a display preference like a window size,
// the same researcher/student toggle either way regardless of which
// project you're in.
const SIDEBAR_COLLAPSED_KEY = 'openlpm:sidebar_collapsed'

function readStoredSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

// Pages a student in the Jena view may open. The sidebar only links to these,
// but the app's other routes are reachable by typing the address, so a
// student (anyone who is not an owner/maintainer) is sent back to the start
// page for anything else. The route table itself stays shared with the
// researcher view; this is the one place that decides who sees what.
const JENA_STUDENT_PATHS = [
  /^$/,
  /^basiskonzepte(\/[^/]+)?$/,
  /^planen$/,
  /^groups(\/[0-9a-f-]{36})?$/,
  /^(aufgabe1|aufgabe2|meine-arbeit)$/,
  /^[0-9a-f-]{36}$/,
]

function JenaStudentGate({
  slug,
  projectId,
  supabase,
  locked,
  children,
}: {
  slug: string
  projectId: string
  supabase: ReturnType<typeof createClient>
  locked: boolean
  children: React.ReactNode
}) {
  const { pathname } = useLocation()
  const rel = pathname.replace(`/dashboard/${slug}`, '').replace(/^\/+|\/+$/g, '')
  const allowed = JENA_STUDENT_PATHS.some((re) => re.test(rel))

  useEffect(() => {
    if (locked && allowed) void logStudentEvent(supabase, projectId, 'page_view', { path: rel || 'lernziele' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rel, locked, allowed])

  if (locked && !allowed) return <Navigate to={`/dashboard/${slug}`} replace />
  return <>{children}</>
}

// Tells the Help menu which space and view the reader is in, so it can list
// the guided tours that belong here (state/tours.tsx). Rendered by both shells.
function TourSpacePublisher({ space }: { space: TourContext | null }) {
  const { setSpace } = useTours()
  const key = space ? `${space.projectId}|${space.slug}|${space.viewId}|${space.templateId}|${space.language}|${space.canManage}` : ''
  useEffect(() => {
    setSpace(space)
    return () => setSpace(null)
    // The key covers every field of space.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, setSpace])
  return null
}

export default function ProjectLayout() {
  const { project: slug } = useParams<{ project: string }>()
  // The Dashboard home shows the introduction text under its stat tiles, so the top banner leaves it out there.
  const onDashboardHome = useLocation().pathname.replace(/\/+$/, '') === `/dashboard/${slug}`
  const [searchParams, setSearchParams] = useSearchParams()
  const supabase = useMemo(() => createClient(), [])
  const { isAdmin } = useSession()
  // Someone who belongs to exactly one space gets no "All spaces" link: it would only send them straight back here
  // (the space list skips itself for them). Same rule the list page uses to skip itself (Susan, 2026-11-08, row 3a1ca563).
  const [onlyOneSpace, setOnlyOneSpace] = useState(false)
  useEffect(() => {
    if (isAdmin) { setOnlyOneSpace(false); return }
    let active = true
    Promise.all([getUserProjects(supabase), listMyPendingRequests(supabase)])
      .then(([mine, pending]) => { if (active) setOnlyOneSpace(mine.length === 1 && pending.length === 0) })
      .catch(() => { if (active) setOnlyOneSpace(false) })
    return () => { active = false }
  }, [supabase, isAdmin])
  const [state, setState] = useState<{ project: ProjectRow | null; role: ProjectMemberRole | null; joinedVia: string | null } | null>(null)
  const [parent, setParent] = useState<{ slug: string; name: string } | null>(null)
  const [defaultBranchId, setDefaultBranchId] = useState<string | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const [views, setViews] = useState<DashboardView[]>([])
  const [assignments, setAssignments] = useState<DashboardViewAssignment[]>([])
  const [viewsReady, setViewsReady] = useState(false)
  const [myGroupIds, setMyGroupIds] = useState<string[]>([])
  const [previewChoice, setPreviewChoice] = useState<string | null>(null)
  // Not one of the fixed 10 sidebar items below -- only shown for a project
  // that actually has curriculum-repository content of its own (e.g. the
  // Germany/New York repository spaces) or has declared grounding in one,
  // so an ordinary LPM project's nav stays exactly Dustin's 10-item spec.
  const [hasRepo, setHasRepo] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)

  useEffect(() => {
    setSidebarCollapsed(readStoredSidebarCollapsed())
  }, [])

  const toggleSidebar = () => {
    setSidebarCollapsed(prev => {
      const next = !prev
      try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0') } catch { /* private window */ }
      return next
    })
  }

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null))
  }, [supabase])

  // Count a space as opened only once it has loaded for this person. A mistyped address or a space they cannot open does not count.
  const loadedSlug = state?.project?.slug
  useEffect(() => {
    if (loadedSlug) recordSpaceVisit(loadedSlug)
  }, [loadedSlug])

  // An old-style `?view=student` link (before Dashboard Custom Views
  // existed) just gets its query param cleaned up now -- there was never
  // more than one view to preview, so there's no single id left to resolve
  // it to automatically; whoever shared that link can use the generalized
  // "Preview as" control instead.
  useEffect(() => {
    if (!slug) return
    if (searchParams.get('view') === 'student') {
      searchParams.delete('view')
      setSearchParams(searchParams, { replace: true })
    }
    try {
      setPreviewChoice(sessionStorage.getItem(activeViewKey(slug)))
    } catch {
      // Private-window/blocked-storage: the choice just won't persist
      // across navigation -- not worth failing the page load over.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug])

  const chooseView = (choice: string) => {
    if (!slug) return
    try { sessionStorage.setItem(activeViewKey(slug), choice) } catch { /* see above */ }
    setPreviewChoice(choice)
  }

  useEffect(() => {
    if (!slug) return
    setState(null)
    getProjectBySlug(supabase, slug).then(setState)
  }, [supabase, slug])

  useEffect(() => {
    setParent(null)
    if (!state?.project?.parent_project_id) return
    supabase
      .from('projects')
      .select('slug, name')
      .eq('id', state.project.parent_project_id)
      .maybeSingle()
      .then(({ data }) => setParent(data))
  }, [supabase, state?.project?.parent_project_id])

  useEffect(() => {
    setDefaultBranchId(null)
    if (!state?.project?.id) return
    supabase
      .from('branches')
      .select('id')
      .eq('project_id', state.project.id)
      .eq('is_trunk', true)
      .maybeSingle()
      .then(({ data }) => setDefaultBranchId(data?.id ?? null))
  }, [supabase, state?.project?.id])

  useEffect(() => {
    setHasRepo(false)
    if (!state?.project?.id) return
    // A curriculum-repository-custom-view (migration 095) never holds
    // records of its own -- it's a view of its parent Curriculum
    // Repository's content, so this checks the PARENT's id rather than the
    // view's own, or the Repository browser tab would wrongly never appear
    // for it.
    const repoCheckId =
      (state.project as any).project_kind === 'curriculum-repository-custom-view'
        ? (state.project as any).parent_project_id ?? state.project.id
        : state.project.id
    hasRepositoryContent(supabase, repoCheckId).then(setHasRepo)
  }, [supabase, state?.project?.id])

  useEffect(() => {
    setViews([])
    setAssignments([])
    setViewsReady(false)
    if (!state?.project?.id) return
    let alive = true
    listDashboardViews(supabase, state.project.id).then(async (vs) => {
      if (!alive) return
      setViews(vs)
      const asg = vs.length > 0 ? await listDashboardViewAssignments(supabase, vs.map((v) => v.id)) : []
      if (!alive) return
      setAssignments(asg)
      setViewsReady(true)
    })
    return () => { alive = false }
  }, [supabase, state?.project?.id])

  useEffect(() => {
    setMyGroupIds([])
    if (!state?.project?.id) return
    listGroupsWithMyMembership(supabase, state.project.id).then((rows) => {
      setMyGroupIds(rows.filter((r) => r.membership).map((r) => r.group.id))
    })
  }, [supabase, state?.project?.id])

  if (!slug || state === null) {
    return <p className="muted">Loading…</p>
  }

  const { project, role, joinedVia } = state

  if (!project) {
    return (
      <div>
        <Link to="/dashboard" className="row muted" style={{ marginBottom: 12 }}>
          <ArrowLeft size={14} />
          Back to your project spaces
        </Link>
        <div className="card empty">
          <ShieldAlert size={32} />
          <p>No project named &ldquo;{slug}&rdquo;.</p>
        </div>
      </div>
    )
  }

  if (!role) {
    // The project row itself is visible to any authenticated user (projects
    // are a browsable directory), but its content isn't -- RLS would just
    // silently return empty results on every content table, which reads as
    // a confusing "there's nothing here" rather than the real reason.
    return (
      <div>
        <Link to="/dashboard" className="row muted" style={{ marginBottom: 12 }}>
          <ArrowLeft size={14} />
          Back to your project spaces
        </Link>
        <div className="card empty">
          <ShieldAlert size={32} />
          <p>You aren&apos;t a member of &ldquo;{project.name}&rdquo;.</p>
          <p className="muted">Ask one of its owners or maintainers to add you.</p>
        </div>
      </div>
    )
  }

  if (!defaultBranchId) {
    return <p className="muted">Loading…</p>
  }

  // project_kind (migration 072/094) isn't in the generated types yet.
  const isRepository = (project as any).project_kind === 'curriculum-repository'
  const isCustomView = (project as any).project_kind === 'curriculum-repository-custom-view'
  // A Theories of Schooling space (migration 256) keeps theory profiles rather than learning goals, so it gets its own short nav.
  const isTheories = (project as any).project_kind === 'theory-of-schooling'

  const canManage = role === 'owner' || role === 'maintainer'

  // Dashboard Custom Views resolution (migration 109) -- see
  // dashboard-views.ts's own comment for the full precedence rules. Only
  // ever meaningful for a standard (non-repository) project: a Curriculum
  // Repository space has its own, already-shorter nav and no UI to define
  // views on it, so this resolves to nothing there regardless.
  const resolution = userId
    ? resolveViewerViews(views, assignments, { userId, role, joinedVia, groupIds: myGroupIds, language: typeof navigator !== 'undefined' ? navigator.language : undefined })
    : { forcedView: null, defaultViewId: null, eligibleViews: [] as DashboardView[] }

  const viewForced = !!resolution.forcedView
  const effectiveChoice = resolution.forcedView ? resolution.forcedView.id : previewChoice ?? resolution.defaultViewId ?? 'full'
  const activeView = effectiveChoice === 'full' ? null : views.find((v) => v.id === effectiveChoice) ?? null

  const isStudentView = activeView?.kind === 'template'
  const templateId = isStudentView ? activeView?.template_id ?? null : null
  // Every template except the original Jena pilot is German/English via
  // CURRICULUM_CONNECTIONS_VIEWS's own language field -- defaulting to German
  // for the Jena id specifically (rather than reading a config that doesn't
  // cover it) keeps its existing chrome unchanged.
  const templateLanguage: 'de' | 'en' =
    templateId === 'jena-biologiedidaktik-de' ? 'de' : getCurriculumConnectionsViewConfig(templateId)?.language ?? 'de'
  const standardViewPageKeys = activeView?.kind === 'standard' ? new Set(activeView.page_keys) : null

  // Whether this session gets a control to switch views at all: an
  // owner/maintainer can always preview any defined view (even on a
  // project with none assigned to them), and a regular member only gets
  // one when they actually have an optional (non-forced) view available --
  // most projects define no views at all, so most members never see this.
  const previewOptions = canManage ? views : resolution.eligibleViews
  const showViewSwitcher = !viewForced && previewOptions.length > 0

  const viewSwitcher = showViewSwitcher && (
    <div className="field" style={{ marginTop: 8, marginBottom: 0 }}>
      <label style={{ fontSize: 11 }}>{canManage ? 'Preview as' : 'Viewing'}</label>
      <select value={effectiveChoice} onChange={(e) => chooseView(e.target.value)}>
        <option value="full">Full view{canManage ? ' (no preview)' : ''}</option>
        {previewOptions.map((v) => (
          <option key={v.id} value={v.id}>{v.name}</option>
        ))}
      </select>
    </div>
  )

  // Only an owner/maintainer gets the sticky banner -- they're doing real
  // admin work and need a constant reminder of which mode they're in. A
  // regular member on an optional view just uses the switcher above
  // directly; there's no separate "exit" action to confuse with a real
  // admin control they don't have anyway.
  const showPreviewBanner = canManage && !!activeView

  // Was "exactly these 10 items, in this order" (Dustin's explicit sidebar
  // spec for the 2026-09-13 restructure) -- relaxed 2026-10-11 (Dustin's own
  // call): Dashboard Custom Views ('standard' kind, below) can narrow a
  // project's sidebar down to only what it needs, so a longer base list no
  // longer means every project sees everything. Projects and Members are
  // still folded into Dashboard; Schema is still folded into Concepts;
  // Explore is still the project-scoped search bar below (not a nav item);
  // Import/export is still a function inside Learning Goals rather than its
  // own tab -- those consolidations stand, this just stops treating the
  // total COUNT as fixed.
  //
  // Calendar's label is the one item here that varies by project language:
  // it shipped 2026-10-10 as "Wochenplan" (German), hardcoded, for every
  // project regardless of language -- a Biologiedidaktik/EvoMentor
  // Thuringia-specific page that leaked into the global default nav. Fixed
  // 2026-10-11: English "Calendar" by default, German "Wochenplan" only for
  // a German-only project, same convention learning-goals-page.tsx already
  // uses (isGermanOnly) to decide whether to show the US-specific import
  // panels. The actual German Biologiedidaktik context (the
  // jena-biologiedidaktik-de template view) renders through a completely
  // separate nav (student-nav.tsx) untouched by this list -- see that
  // file's own "Wochenplan" entry, added the same day, for why this page
  // needed to reach it from a second place, not just stop reaching everyone
  // else by mistake.
  //
  // Each item's `key` matches dashboard-view-pages.ts's shared registry --
  // a Dashboard Custom View ('standard' kind) narrows this list down to its
  // own page_keys; Dashboard itself is never narrowed out, it's the view's
  // own home page.
  const isGermanOnly = project.working_languages?.length === 1 && project.working_languages[0] === 'de'
  const standardNavItems: Array<ProjectNavItem & { key: string }> = [
    { key: 'dashboard', href: `/dashboard/${slug}`, icon: <FileText size={14} />, label: 'Dashboard' },
    { key: 'learning-goals', href: `/dashboard/${slug}/learning-goals`, icon: <Layers size={14} />, label: 'Learning Goals', end: false },
    { key: 'methods', href: `/dashboard/${slug}/methods`, icon: <GraduationCap size={14} />, label: 'Methods' },
    { key: 'concepts', href: `/dashboard/${slug}/concepts`, icon: <Sparkles size={14} />, label: 'Concepts', end: false },
    { key: 'theories', href: `/dashboard/${slug}/theories`, icon: <Lightbulb size={14} />, label: 'Theories', end: false },
    { key: 'strands', href: `/dashboard/${slug}/strands`, icon: <GitBranch size={14} />, label: 'Strands', end: false },
    { key: 'calendar', href: `/dashboard/${slug}/calendar`, icon: <CalendarRange size={14} />, label: isGermanOnly ? 'Wochenplan' : 'Calendar' },
    { key: 'time', href: `/dashboard/${slug}/time`, icon: <Hourglass size={14} />, label: 'Time' },
    { key: 'literature', href: `/dashboard/${slug}/literature`, icon: <BookOpen size={14} />, label: 'Literature' },
    { key: 'review', href: `/dashboard/${slug}/review`, icon: <Clock size={14} />, label: 'Review' },
    { key: 'discussions', href: `/dashboard/${slug}/discussions`, icon: <MessageSquare size={14} />, label: 'Discussions' },
    { key: 'notebooks', href: `/dashboard/${slug}/notebooks`, icon: <Network size={14} />, label: 'Notebooks', end: false },
    ...(groupsSettings(project).enabled ? [{ key: 'groups', href: `/dashboard/${slug}/groups`, icon: <Users size={14} />, label: 'Groups', end: false }] : []),
    ...(groupsSettings(project).enabled && canManage && (project as any).student_view_template ? [{ key: 'student-work', href: `/dashboard/${slug}/arbeiten`, icon: <ClipboardList size={14} />, label: isGermanOnly ? 'Arbeiten der Studierenden' : 'Student work', end: false }] : []),
    { key: 'analytics', href: `/dashboard/${slug}/analytics`, icon: <BarChart3 size={14} />, label: 'Analytics' },
    ...(hasRepo ? [{ key: 'curriculum-repository', href: `/dashboard/${slug}/curriculum-repository`, icon: <Library size={14} />, label: 'Curriculum Repository', end: false }] : []),
    { key: 'settings', href: `/dashboard/${slug}/settings`, icon: <Settings size={14} />, label: 'Settings', end: false },
  ]

  // A Curriculum Repository gets a deliberately different, much shorter
  // nav -- real feedback d9522fb3: "they won't have theories, literature,
  // review, etc. necessarily." It still gets Dashboard (which already
  // folds in Members/Projects-in-this-Space) and the Curriculum Repository
  // browser itself (still gated on hasRepo -- the PARENT "Curriculum
  // Repositories" space holds no records of its own, just two
  // sub-repositories, so it doesn't get that tab either). A
  // curriculum-repository-custom-view (migration 095) gets the exact same
  // reduced nav -- it's a view of the same underlying content, just with
  // its own membership and never listed in the main switcher (see
  // project-switcher-page.tsx). Dashboard Custom Views (migration 109)
  // never apply here -- this nav isn't built from the shared page registry
  // and there's no UI to define a view on a repository-kind project.
  // Real feedback 67375983 (2026-10-01): "settings page should be at the
  // bottom of the sidebar menu." Shown to every member, including
  // non-owners/maintainers -- same as today's Members list, the page itself
  // still gates each editable section (color, invites, self-join, student
  // view, danger zone) to canManage/owner exactly as before.
  // A Theories of Schooling space (migration 256) shows the Atlas, its Profiles, the Prompt context page and Settings (which holds the
  // members). Dashboard Custom Views never apply to it, for the same reason as above.
  const nav = isTheories
    ? [
        { href: `/dashboard/${slug}/atlas`, icon: <Compass size={14} />, label: 'Atlas', end: false },
        { href: `/dashboard/${slug}/profiles`, icon: <FileJson size={14} />, label: 'Profiles', end: false },
        { href: `/dashboard/${slug}/prompt-context`, icon: <MessageSquareText size={14} />, label: 'Prompt context', end: false },
        { href: `/dashboard/${slug}/settings`, icon: <Settings size={14} />, label: 'Settings', end: false },
      ]
    : isRepository || isCustomView
    ? [
        { href: `/dashboard/${slug}`, icon: <FileText size={14} />, label: 'Dashboard' },
        ...(hasRepo ? [{ href: `/dashboard/${slug}/curriculum-repository`, icon: <Library size={14} />, label: 'Curriculum Repository', end: false }] : []),
        ...(hasRepo ? [{ href: `/dashboard/${slug}/curriculum-structure`, icon: <ListTree size={14} />, label: 'Structure' }] : []),
        ...(hasRepo ? [{ href: `/dashboard/${slug}/timeline`, icon: <CalendarRange size={14} />, label: 'Timeline' }] : []),
        ...(hasRepo ? [{ href: `/dashboard/${slug}/context`, icon: <Newspaper size={14} />, label: 'News & Debates' }] : []),
        ...(hasRepo ? [{ href: `/dashboard/${slug}/regional-assets`, icon: <Landmark size={14} />, label: 'Regional assets' }] : []),
        ...(hasRepo ? [{ href: `/dashboard/${slug}/map`, icon: <MapIcon size={14} />, label: 'Map', end: false }] : []),
        { href: `/dashboard/${slug}/settings`, icon: <Settings size={14} />, label: 'Settings', end: false },
      ]
    : standardViewPageKeys
    ? standardNavItems.filter((item) => item.key === 'dashboard' || standardViewPageKeys.has(item.key))
    : standardNavItems

  const context: ProjectOutletContext = { project, role, slug, supabase, defaultBranchId, isStudentView, templateId, viewsReady }
  const isSpace = !project.parent_project_id
  // Tours that belong to a template view are matched on the template, tours
  // for a standard view on that view's own id.
  const tourSpace: TourContext | null = viewsReady
    ? {
        projectId: project.id,
        slug,
        projectName: project.name,
        viewId: activeView?.id ?? null,
        templateId,
        language: isStudentView ? templateLanguage : isGermanOnly ? 'de' : 'en',
        canManage,
      }
    : null

  if (isStudentView) {
    return (
      <div className="project-shell student-shell">
        <TourSpacePublisher space={tourSpace} />
        <aside className={`project-side${sidebarCollapsed ? ' collapsed' : ''}`} data-tour="sidebar">
          <div className="project-side-top">
            {!onlyOneSpace && (
              <Link to="/dashboard" className="row muted" title={templateLanguage === 'de' ? 'Alle Bereiche' : 'All project spaces'}>
                <ArrowLeft size={14} />
                <span className="nav-label">{templateLanguage === 'de' ? 'Alle Bereiche' : 'All spaces'}</span>
              </Link>
            )}
            <button
              type="button"
              className="sidebar-toggle"
              data-tour="sidebar.toggle"
              onClick={toggleSidebar}
              title={
                templateLanguage === 'de'
                  ? sidebarCollapsed ? 'Seitenleiste ausklappen' : 'Seitenleiste einklappen'
                  : sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'
              }
            >
              {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            </button>
          </div>
          <h2 className="project-side-title" style={{ marginTop: 10, marginBottom: 2 }}>{project.name}</h2>
          {viewSwitcher}
          <StudentNav slug={slug} groupsEnabled={groupsSettings(project).enabled} templateId={templateId} canManage={canManage} />
        </aside>
        <div className="project-main">
          {showPreviewBanner && (
            // Real bug reported live 2026-09-30: the exit was a small text
            // link inside a thin gray notice bar -- easy to miss entirely
            // next to the student view's own bright colored cards/headers,
            // and once missed, sessionStorage keeps the preview flag set
            // for that whole browser tab, making it look like there's no
            // way back at all. Sticky, high-contrast, a real button, and
            // repeated on every student page (this shell wraps all of
            // them) -- not something to have to scroll up and hunt for.
            <div className="preview-exit-bar">
              <span>👁 You&apos;re previewing the &ldquo;{activeView?.name}&rdquo; view.</span>
              <button type="button" className="btn btn-primary btn-mini" onClick={() => chooseView('full')}>
                <ArrowLeft size={12} />
                Exit preview — back to the full researcher view
              </button>
            </div>
          )}
          {isSandboxTemplate(templateId) && (
            <div className="notice notice-bad" style={{ marginBottom: 12 }}>
              <strong>SANDBOX.</strong> Dieser Bereich ist für synthetische (KI-erzeugte) Testpersonen. Nichts hier stammt von Studierenden des Seminars.
            </div>
          )}
          {isJenaTemplate(templateId) ? (
            <JenaStudentGate slug={slug} projectId={project.id} supabase={supabase} locked={!canManage}>
              <Outlet context={context} />
            </JenaStudentGate>
          ) : getCurriculumConnectionsViewConfig(templateId) ? (
            <ComparisonProvider context={context}>
              <Outlet context={context} />
            </ComparisonProvider>
          ) : (
            <Outlet context={context} />
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="project-shell">
      <TourSpacePublisher space={tourSpace} />
      <aside className={`project-side${sidebarCollapsed ? ' collapsed' : ''}`} data-tour="sidebar">
        <div className="project-side-top">
          {!onlyOneSpace && (
            <Link to="/dashboard" className="row muted" title="All project spaces">
              <ArrowLeft size={14} />
              <span className="nav-label">All project spaces</span>
            </Link>
          )}
          <button type="button" className="sidebar-toggle" data-tour="sidebar.toggle" onClick={toggleSidebar} title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>
        <div className="project-side-info">
          <p className="muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em', marginTop: 10, marginBottom: 0 }}>
            {isCustomView ? 'Custom View' : isTheories ? 'Theories of Schooling Space' : isRepository ? (isSpace ? 'Curriculum Repository Space' : 'Curriculum Repository') : (isSpace ? 'Project Space' : 'Project')}
          </p>
          <h2 style={{ marginTop: 2, marginBottom: 2 }}>{project.name}</h2>
          {parent && (
            <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
              {isCustomView ? 'A view of ' : 'Part of the '}
              <Link to={`/dashboard/${parent.slug}`}>{parent.name}</Link>
              {isCustomView ? '' : ` ${isRepository ? 'Curriculum Repository' : 'Project Space'}`}
            </p>
          )}
          <div className="row" style={{ flexWrap: 'wrap', marginTop: 4 }}>
            {isTheories ? <TosProgressBadge supabase={supabase} projectId={project.id} /> : <EpistemicStatusBadge status={project.epistemic_status} />}
            <MaturityBadge status={project.maturity} />
            <WorkingLanguagesTag languages={project.working_languages} />
          </div>
          {viewSwitcher}
        </div>
        <ProjectNav items={nav} />
      </aside>

      <div className="project-main">
        {showPreviewBanner && (
          <div className="preview-exit-bar">
            <span>👁 You&apos;re previewing the &ldquo;{activeView?.name}&rdquo; view.</span>
            <button type="button" className="btn btn-primary btn-mini" onClick={() => chooseView('full')}>
              <ArrowLeft size={12} />
              Exit preview — back to the full researcher view
            </button>
          </div>
        )}
        {!isTheories && (
          <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 12 }}>
            <LpmSearchBar project={project} slug={slug} supabase={supabase} />
          </div>
        )}
        <ProjectIntroBanner project={project} supabase={supabase} showDescription={!onDashboardHome} />
        <Outlet context={context} />
      </div>
    </div>
  )
}
