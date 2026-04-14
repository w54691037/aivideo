function App() {
  const { toasts, show: toast } = useToast();
  const controller = useAppController(toast);

  return (
    <>
      <AppShell controller={controller} toast={toast} />
      <Toasts toasts={toasts} />
    </>
  );
}
