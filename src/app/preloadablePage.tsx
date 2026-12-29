import { createElement, lazy, type ComponentType } from 'react';

type PageModule<Props extends object> = { default: ComponentType<Props> };

// Share the resolved component as well as the import promise. A fulfilled
// native import still resolves asynchronously when first passed to React.lazy;
// rendering the known component avoids an unnecessary Suspense fallback.
export function preloadablePage<Props extends object = Record<string, never>>(
  importPage: () => Promise<PageModule<Props>>,
) {
  let loaded: PageModule<Props> | undefined;
  let pending: Promise<PageModule<Props>> | undefined;
  const load = () => {
    if (!pending)
      pending = importPage().then(
        (page) => {
          loaded = page;
          return page;
        },
        (error) => {
          pending = undefined;
          throw error;
        },
      );
    return pending;
  };
  const LazyPage = lazy(load);
  function Page(props: Props) {
    return loaded
      ? createElement(loaded.default, props)
      : createElement(LazyPage, props);
  }
  return { load, Page };
}
