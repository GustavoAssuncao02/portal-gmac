import './adminTools.css'

// `actions`: what goes on the line of the title (search, filters). Without a title the screen brings its own heading.
export default function AdminWorkspace({ title, actions, Sidebar, WorkspaceTabs, navigationProps, children }) {
  return <div className="dashboard-shell admin-tools-shell"><Sidebar {...navigationProps} /><main className="admin-tools-main"><WorkspaceTabs {...navigationProps} />{title && <header className="admin-tools-heading"><h1>{title}</h1>{actions}</header>}{children}</main></div>
}
