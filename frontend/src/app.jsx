function App() {
  const { toasts, show: toast } = useToast();
  const controller = useAppController(toast);

  return (
    <ErrorBoundary>
      <AppShell controller={controller} toast={toast} />
      <Toasts toasts={toasts} />
    </ErrorBoundary>
  );
}
