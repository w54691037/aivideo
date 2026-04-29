/**
 * 移动端 UI 组件：MobileProjectBar（顶部项目切换）+ MobileNav（底部导航）。
 * 与 Sidebar 共享 NAV / getWorkflowStatusIcon（定义于 core/helpers.jsx）。
 */

function MobileProjectBar({ projects, currentProject, setCurrentProject, onNewProject, onUploadScript, onOpenStory }) {
  return (
    <div className="mobile-project">
      <select
        value={currentProject?.id || ''}
        onChange={e => {
          const p = projects.find(x => x.id === e.target.value);
          if (p) setCurrentProject(p);
        }}
      >
        <option value="">-- 选择项目 --</option>
        {projects.map(p => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>
      <div className="mobile-project-actions">
        <button className="btn btn-ghost btn-sm" onClick={onUploadScript}>上传剧本</button>
        <button className="btn btn-ghost btn-sm" onClick={onOpenStory}>剧本创作</button>
        <button className="btn btn-primary btn-sm" onClick={onNewProject}>新建项目</button>
      </div>
    </div>
  );
}

function MobileNav({ activeWorkflowStep, onNavigateStep, stageStatus = {}, workflowStatus = {} }) {
  return (
    <div className="mobile-nav">
      {NAV.map(n => {
        const isActive = activeWorkflowStep === n.id;
        const status = workflowStatus[n.id] || stageStatus[n.id] || 'pending';
        return (
          <button
            key={n.id}
            data-testid={`mobile-nav-${n.id}`}
            className={`mobile-nav-item ${isActive ? 'active' : ''}`}
            onClick={() => onNavigateStep(n.id)}
          >
            <span className="icon">{n.icon}</span>
            <span>{n.label}</span>
            <span
              className={`mobile-nav-state ${status}`}
              data-testid={`mobile-nav-status-${n.id}`}
              data-status={status}
            >
              {getWorkflowStatusIcon(status)}
            </span>
          </button>
        );
      })}
    </div>
  );
}
