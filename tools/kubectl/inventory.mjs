/**
 * Инвентаризация команд kubectl — источник раздела «Команды kubectl» (kubectl/).
 *
 * Состав команд и подкоманд, их официальные описания, синтаксис и флаги берутся из снимка
 * справки настоящего kubectl (help.json, его пишет tools/kubectl/snapshot.mjs). Здесь — то, что
 * пишем мы: русские названия групп, подзаголовок статьи, одна фраза для оглавления и связи между
 * статьями. Текст статьи — tools/kubectl/articles/<id>.html. Страницы собирает tools/kubectl.mjs.
 *
 * Порядок статей: сначала шпаргалка, затем команды в порядке `kubectl --help`.
 */

/** Чем и на чём проверены примеры статей (вывод в терминалах — настоящий). */
export const CHECKED = {
  date: '2026-12-12',
  client: 'v1.37.4',
  server: 'v1.37.0',
  kustomize: 'v5.8.1',
  cluster: 'kind v0.33.0: lab-control-plane, lab-worker, lab-worker2; containerd 2.3, CNI kindnet, metrics-server v0.8.0',
};

/** Группы — как в `kubectl --help` (название группы в справке → по-русски). */
export const GROUPS = {
  'Basic Commands (Beginner)': { id: 'basic', title: 'Основные: создание объектов', about: 'Создать объект одной командой, опубликовать его как Service, запустить под и поменять отдельные поля.' },
  'Basic Commands (Intermediate)': { id: 'inter', title: 'Основные: чтение и правка', about: 'Посмотреть объекты, узнать поля схемы, поправить и удалить.' },
  'Deploy Commands': { id: 'deploy', title: 'Развёртывание', about: 'Выкладка, откат и масштабирование рабочих нагрузок.' },
  'Cluster Management Commands': { id: 'cluster', title: 'Управление кластером', about: 'Узлы, их taints и обслуживание, сертификаты, потребление ресурсов.' },
  'Troubleshooting and Debugging Commands': { id: 'debug', title: 'Диагностика и отладка', about: 'События, логи, вход в контейнер, проброс портов, копирование файлов, проверка прав, отладочные контейнеры.' },
  'Advanced Commands': { id: 'advanced', title: 'Декларативная работа', about: 'Применить манифесты, сравнить с кластером, точечно пропатчить, заменить, дождаться состояния, собрать Kustomize.' },
  'Settings Commands': { id: 'settings', title: 'Метки, аннотации, оболочка', about: 'Метки и аннотации объектов, автодополнение в оболочке.' },
  'Other Commands': { id: 'other', title: 'Прочие: API, конфигурация, плагины', about: 'Что умеет API-сервер, kubeconfig и kuberc, плагины, версии.' },
  Options: { id: 'options', title: 'Глобальные флаги', about: 'Флаги, которые принимает любая команда kubectl.' },
};

/** Шпаргалка — первая статья раздела. */
export const CHEATSHEET = {
  id: 'cheatsheet',
  title: 'Шпаргалка kubectl для CKA',
  short: 'Шпаргалка',
  subtitle: 'Команды kubectl и сопутствующих утилит (kubeadm, etcdctl, crictl, helm) по темам программы CKA — со ссылками на подробные статьи',
  summary: 'Топ-25 команд, настройка терминала и команды по каждой теме экзамена CKA на одной странице.',
};

/**
 * Статьи о командах: id — команда kubectl; title — что делает (по-русски, коротко);
 * subtitle — подзаголовок статьи; related — связанные команды (id статей).
 */
export const COMMANDS = [
  // Basic Commands (Beginner)
  { id: 'create', title: 'Создать объект из файла или одной командой', subtitle: 'Императивное создание ресурсов: 17 генераторов — от Deployment и Secret до Role и токена ServiceAccount — и заготовки YAML через --dry-run', related: ['apply', 'run', 'expose', 'replace', 'set'] },
  { id: 'expose', title: 'Опубликовать под или Deployment как Service', subtitle: 'Service по селектору существующего объекта: порты, типы ClusterIP, NodePort и LoadBalancer', related: ['create', 'run', 'port-forward', 'get', 'describe'] },
  { id: 'run', title: 'Запустить под с образом', subtitle: 'Один под одной командой: временные поды для проверки сети, заготовки манифестов, своя команда и аргументы', related: ['create', 'expose', 'exec', 'attach', 'delete'] },
  { id: 'set', title: 'Изменить отдельные поля объекта', subtitle: 'Образ, переменные окружения, ресурсы, ServiceAccount, селектор и субъекты привязки — без редактирования YAML', related: ['rollout', 'edit', 'patch', 'create'] },
  // Basic Commands (Intermediate)
  { id: 'explain', title: 'Описание полей ресурса', subtitle: 'Документация по схеме API прямо в терминале: поля, типы, вложенность, --recursive', related: ['api-resources', 'get', 'create'] },
  { id: 'get', title: 'Показать объекты', subtitle: 'Главная команда чтения: селекторы, все форматы вывода, JSONPath, custom-columns, сортировка и слежение', related: ['describe', 'events', 'explain', 'api-resources', 'wait'] },
  { id: 'edit', title: 'Править объект в редакторе', subtitle: 'kubectl edit: как он применяет изменения, что делать с неизменяемыми полями и копией в /tmp', related: ['apply', 'patch', 'replace', 'set'] },
  { id: 'delete', title: 'Удалить объекты', subtitle: 'По имени, файлу, селектору; ожидание, finalizers, каскадное удаление и немедленное удаление подов', related: ['create', 'apply', 'replace', 'drain', 'wait'] },
  // Deploy Commands
  { id: 'rollout', title: 'Управлять выкладкой', subtitle: 'Статус, история, откат, перезапуск, пауза и продолжение выкладки Deployment, DaemonSet и StatefulSet', related: ['set', 'scale', 'annotate', 'apply', 'wait'] },
  { id: 'scale', title: 'Изменить число реплик', subtitle: 'Масштабирование Deployment, ReplicaSet, StatefulSet и Job с условиями на текущее состояние', related: ['autoscale', 'rollout', 'get'] },
  { id: 'autoscale', title: 'Создать HorizontalPodAutoscaler', subtitle: 'HPA одной командой: границы реплик, цели по CPU и памяти, что нужно для работы', related: ['scale', 'top', 'set', 'describe'] },
  // Cluster Management Commands
  { id: 'certificate', title: 'Одобрить или отклонить CSR', subtitle: 'CertificateSigningRequest: выпуск клиентского сертификата пользователю от ключа до kubeconfig', related: ['config', 'auth', 'create', 'get'] },
  { id: 'cluster-info', title: 'Адреса кластера и дамп состояния', subtitle: 'Где API-сервер и CoreDNS; cluster-info dump для разбора аварий и отчётов', related: ['version', 'get', 'events', 'config'] },
  { id: 'top', title: 'Потребление CPU и памяти', subtitle: 'Узлы, поды и контейнеры по данным metrics-server; сортировка и как читать цифры', related: ['autoscale', 'describe', 'get'] },
  { id: 'cordon', title: 'Запретить размещение на узле', subtitle: 'Пометить узел unschedulable: новые поды на него не попадут, старые остаются', related: ['uncordon', 'drain', 'taint'] },
  { id: 'uncordon', title: 'Разрешить размещение на узле', subtitle: 'Вернуть узел в работу после обслуживания', related: ['cordon', 'drain'] },
  { id: 'drain', title: 'Освободить узел перед обслуживанием', subtitle: 'Выселение подов с учётом PodDisruptionBudget: DaemonSet, emptyDir, поды без контроллера, таймауты', related: ['cordon', 'uncordon', 'taint', 'delete'] },
  { id: 'taint', title: 'Taints узлов', subtitle: 'Добавить, изменить и снять taint; эффекты NoSchedule, PreferNoSchedule, NoExecute и tolerations', related: ['cordon', 'drain', 'label', 'describe'] },
  // Troubleshooting and Debugging Commands
  { id: 'describe', title: 'Подробно об объекте и его событиях', subtitle: 'Первая команда диагностики: состояние, условия, события и связанные объекты в одном выводе', related: ['get', 'events', 'logs', 'debug'] },
  { id: 'logs', title: 'Логи контейнера', subtitle: 'Текущие и предыдущие логи, несколько контейнеров и подов сразу, поток, время и префиксы', related: ['describe', 'exec', 'debug', 'events'] },
  { id: 'attach', title: 'Подключиться к работающему контейнеру', subtitle: 'Ввод и вывод основного процесса контейнера — чем attach отличается от exec', related: ['exec', 'run', 'logs', 'debug'] },
  { id: 'exec', title: 'Выполнить команду в контейнере', subtitle: 'Оболочка внутри пода, команды с аргументами, выбор контейнера, разделитель --', related: ['attach', 'cp', 'debug', 'logs'] },
  { id: 'port-forward', title: 'Пробросить порт к поду', subtitle: 'Локальный порт к поду, Deployment или Service через API-сервер — без публикации наружу', related: ['proxy', 'expose', 'exec'] },
  { id: 'proxy', title: 'Прокси к API-серверу', subtitle: 'Локальный HTTP-вход в API кластера: curl к ресурсам, сервисам и подам без токенов в команде', related: ['port-forward', 'get', 'api-resources', 'auth'] },
  { id: 'cp', title: 'Копировать файлы в контейнер и из него', subtitle: 'Файлы и каталоги между машиной и контейнером; почему нужен tar в образе', related: ['exec', 'debug', 'logs'] },
  { id: 'auth', title: 'Проверить права', subtitle: 'can-i для себя и от имени других, whoami, reconcile для RBAC-манифестов', related: ['create', 'certificate', 'config', 'get'] },
  { id: 'debug', title: 'Отладочные контейнеры и копии подов', subtitle: 'Ephemeral-контейнер в живом поде, копия пода с другим образом или командой, отладка узла, профили', related: ['exec', 'logs', 'describe', 'attach', 'cp'] },
  { id: 'events', title: 'События кластера', subtitle: 'Отдельная команда для событий: по объекту, по типу, в порядке времени и в потоке', related: ['describe', 'get', 'logs'] },
  // Advanced Commands
  { id: 'diff', title: 'Сравнить манифест с кластером', subtitle: 'Что изменит apply — до применения; код выхода, свой diff, серверная проверка', related: ['apply', 'kustomize', 'replace'] },
  { id: 'apply', title: 'Декларативно применить манифесты', subtitle: 'Создать или обновить из файлов, каталогов и Kustomize; трёхстороннее слияние, server-side apply, prune', related: ['diff', 'create', 'replace', 'kustomize', 'delete', 'edit'] },
  { id: 'patch', title: 'Точечно изменить поля', subtitle: 'Strategic merge, JSON merge и JSON patch; подресурсы status и resize', related: ['edit', 'apply', 'set', 'replace'] },
  { id: 'replace', title: 'Заменить объект целиком', subtitle: 'Полная замена из манифеста и replace --force для неизменяемых полей', related: ['apply', 'edit', 'delete', 'create'] },
  { id: 'wait', title: 'Дождаться состояния', subtitle: 'Условия, удаление, создание и произвольный JSONPath — для скриптов и проверок', related: ['rollout', 'get', 'delete'] },
  { id: 'kustomize', title: 'Собрать Kustomize', subtitle: 'Базы и оверлеи, генераторы ConfigMap и Secret, патчи — и связка с apply -k', related: ['apply', 'diff', 'delete'] },
  // Settings Commands
  { id: 'label', title: 'Метки объектов', subtitle: 'Добавить, перезаписать и снять метки; метки узлов для nodeSelector; селекторы', related: ['annotate', 'get', 'taint'] },
  { id: 'annotate', title: 'Аннотации объектов', subtitle: 'Служебные пометки: change-cause для истории выкладок, StorageClass по умолчанию и другие', related: ['label', 'rollout', 'patch'] },
  { id: 'completion', title: 'Автодополнение в оболочке', subtitle: 'bash, zsh, fish и PowerShell; автодополнение для alias k', related: ['config', 'kuberc', 'options'] },
  // Other Commands
  { id: 'api-resources', title: 'Типы ресурсов API', subtitle: 'Все виды объектов кластера: короткие имена, группа и версия, namespaced, глаголы', related: ['api-versions', 'explain', 'get', 'auth'] },
  { id: 'api-versions', title: 'Версии групп API', subtitle: 'Какие group/version обслуживает API-сервер', related: ['api-resources', 'version', 'explain'] },
  { id: 'config', title: 'Kubeconfig: кластеры, пользователи, контексты', subtitle: 'Все 15 подкоманд: переключение контекстов, namespace по умолчанию, добавление пользователя и кластера', related: ['certificate', 'auth', 'kuberc', 'options'] },
  { id: 'kuberc', title: 'Личные настройки kubectl (kuberc)', subtitle: 'Файл ~/.kube/kuberc: свои псевдонимы команд и флаги по умолчанию', related: ['config', 'completion', 'options'] },
  { id: 'plugin', title: 'Плагины kubectl', subtitle: 'Как устроены плагины kubectl-*, где kubectl их ищет и как написать свой', related: ['options', 'kuberc'] },
  { id: 'version', title: 'Версии клиента и сервера', subtitle: 'Версия kubectl, API-сервера и Kustomize; правило совместимости версий', related: ['api-versions', 'cluster-info'] },
  { id: 'options', title: 'Глобальные флаги', subtitle: 'Флаги любой команды: namespace, контекст, kubeconfig, имперсонация, таймаут, подробность журнала -v', related: ['config', 'auth', 'kuberc'] },
];

/** Ссылка на официальную справку команды (или подкоманды) на kubernetes.io. */
export function officialUrl(id, sub) {
  if (id === CHEATSHEET.id) return 'https://kubernetes.io/docs/reference/kubectl/quick-reference/';
  const base = 'https://kubernetes.io/docs/reference/kubectl/generated/kubectl_' + id + '/';
  return sub ? base + 'kubectl_' + id + '_' + sub.join('_') + '/' : base;
}
