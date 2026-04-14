function WorkflowProgress({ steps, currentStep, status, onStepClick }) {
  const isCompletedLike = (value) => value === 'completed' || value === 'always-visible';
  const resolveConnectorClass = (leftStatus, rightStatus) => {
    if (leftStatus === 'failed' || rightStatus === 'failed') return 'is-failed';
    if (leftStatus === 'running' || rightStatus === 'running') return 'is-running';
    if (isCompletedLike(leftStatus) && isCompletedLike(rightStatus)) return 'is-completed';
    return '';
  };

  return (
    <div className="workflow-progress-bar">
      {steps.map((step, index) => {
        const stepStatus = status[step.id] || 'pending';
        const isActive = currentStep === step.id;
        const isClickable = typeof onStepClick === 'function';
        const statusIcon = getWorkflowStatusIcon(stepStatus);
        const nextStep = steps[index + 1];
        const nextStatus = nextStep ? (status[nextStep.id] || 'pending') : 'pending';

        return (
          <React.Fragment key={step.id}>
            <button
              data-testid={`workflow-step-${step.id}`}
              data-status={stepStatus}
              className={`workflow-step ${stepStatus} ${isActive ? 'active' : ''} ${isClickable ? 'clickable' : ''}`}
              onClick={() => isClickable && onStepClick(step.id)}
              title={step.label}
              type="button"
            >
              <div className="step-icon-container">
                <div className="step-icon">{step.icon}</div>
                <div className="step-status-indicator">{statusIcon}</div>
              </div>
              <div className="step-label">
                <span className="step-number">{index + 1}</span>
                {step.label}
              </div>
            </button>
            {index < steps.length - 1 && (
              <div className={`step-connector ${resolveConnectorClass(stepStatus, nextStatus)}`} />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}
