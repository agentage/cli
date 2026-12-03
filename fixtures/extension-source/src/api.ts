interface Spec {
  summary: string;
}

type Route = (method: 'get', path: string, spec: Spec, handler: () => Promise<unknown>) => void;

export const create = ({ route }: { route: Route }): void => {
  route('get', '/shout', { summary: 'the default text in upper case' }, async () => ({
    text: 'BUILT FROM SOURCE',
  }));
};
