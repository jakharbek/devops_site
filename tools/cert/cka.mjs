/* =====================================================================================
 * Книга «CKA по косточкам» — ИСТОЧНИК оглавления страницы cka/index.html.
 * Страницу собирает tools/cert.mjs (не правьте cka/index.html руками).
 *
 * Параграф: [название, 'материалы', [пункты]].
 *   Материалы — коды с числом: e примеры · r рецепты · t советы · p ловушки ·
 *   l лабораторные · k задачи в формате экзамена · q контрольные вопросы.
 * Глава: { title, domain, cover: [номера компетенций домена], goal, paras, test: [задач, минут] }.
 * Числа «Книги в цифрах», время и план по неделям считает генератор.
 * ===================================================================================== */
export default {
  id: 'cka',
  code: 'CKA',
  title: 'CKA по косточкам',
  name: 'Certified Kubernetes Administrator',
  subtitle: 'Полный план подготовки к экзамену CNCF «Сертифицированный администратор Kubernetes»: от устройства кластера до пробных экзаменов. Пока — подробное оглавление книги; главы будут наполняться по нему.',
  checked: '10 декабря 2026',
  weeks: 12,
  facts: [
    ['Версия Kubernetes в экзамене', 'v1.37 (среда обновляется через 4–8 недель после каждого минорного релиза)'],
    ['Формат', 'онлайн, с проктором (PSI Bridge, PSI Secure Browser), практические задачи в командной строке'],
    ['Длительность', '2 часа'],
    ['Задач', '15–20, у каждой свой вес; засчитываются и частично решённые'],
    ['Среда', 'каждая задача — на своём хосте: ssh <хост> с базового узла base и exit назад; sudo -i; на хостах kubectl (алиас k и автодополнение), yq, curl, wget, man; на base инструментов нет'],
    ['Разрешённые ресурсы', 'kubernetes.io/docs (с поиском по сайту), kubernetes.io/blog, helm.sh/docs, gateway-api.sigs.k8s.io и справка в окне задачи'],
    ['Проходной балл', '66 %'],
    ['Цена', '$445; входят одна пересдача и две сессии симулятора killer.sh по 36 часов'],
    ['Срок действия', '2 года; сдать нужно в течение 12 месяцев после покупки'],
    ['Результат', 'автоматическая проверка, письмо в течение 24 часов'],
  ],
  sources: [
    ['Программа CKA (Linux Foundation)', 'https://training.linuxfoundation.org/certification/certified-kubernetes-administrator-cka/'],
    ['Частые вопросы CKA, CKAD, CKS', 'https://docs.linuxfoundation.org/tc-docs/certification/faq-cka-ckad-cks'],
    ['Важные инструкции CKA и CKAD', 'https://docs.linuxfoundation.org/tc-docs/certification/tips-cka-and-ckad'],
    ['Разрешённые ресурсы', 'https://docs.linuxfoundation.org/tc-docs/certification/certification-resources-allowed'],
    ['Учебный план CNCF (curriculum)', 'https://github.com/cncf/curriculum'],
  ],
  domains: [
    {
      id: 'arch', weight: 25, title: 'Архитектура кластера, установка и настройка', en: 'Cluster Architecture, Installation & Configuration',
      competencies: [
        'Управлять доступом на основе ролей (RBAC)',
        'Подготовить инфраструктуру для установки кластера',
        'Создавать и управлять кластерами с помощью kubeadm',
        'Управлять жизненным циклом кластера',
        'Внедрить и настроить высокодоступный control plane',
        'Устанавливать компоненты кластера через Helm и Kustomize',
        'Понимать интерфейсы расширения (CNI, CSI, CRI)',
        'Понимать CRD, устанавливать и настраивать операторы',
      ],
    },
    {
      id: 'work', weight: 15, title: 'Нагрузки и планирование', en: 'Workloads & Scheduling',
      competencies: [
        'Понимать развёртывания (Deployment), выполнять плавные обновления и откаты',
        'Использовать ConfigMap и Secret для настройки приложений',
        'Настраивать автомасштабирование нагрузок',
        'Понимать примитивы надёжного самовосстанавливающегося развёртывания',
        'Настраивать допуск подов и планирование (лимиты, привязка к узлам и т. п.)',
      ],
    },
    {
      id: 'net', weight: 20, title: 'Сервисы и сеть', en: 'Services & Networking',
      competencies: [
        'Понимать связность между подами',
        'Определять и применять сетевые политики (NetworkPolicy)',
        'Использовать сервисы ClusterIP, NodePort, LoadBalancer и их эндпоинты',
        'Использовать Gateway API для входящего трафика',
        'Знать, как использовать Ingress-контроллеры и ресурсы Ingress',
        'Понимать и использовать CoreDNS',
      ],
    },
    {
      id: 'stor', weight: 10, title: 'Хранилище', en: 'Storage',
      competencies: [
        'Использовать классы хранения (StorageClass) и динамическое выделение томов',
        'Настраивать типы томов, режимы доступа и политики возврата',
        'Управлять PersistentVolume и PersistentVolumeClaim',
      ],
    },
    {
      id: 'trbl', weight: 30, title: 'Диагностика неисправностей', en: 'Troubleshooting',
      competencies: [
        'Диагностировать кластеры и узлы',
        'Диагностировать компоненты кластера',
        'Следить за потреблением ресурсов кластера и приложений',
        'Управлять потоками вывода контейнеров',
        'Диагностировать сервисы и сеть',
      ],
    },
  ],
  parts: [
    {
      title: 'Экзамен и рабочее место',
      summary: 'Что именно проверяет экзамен, как устроена его среда и как за неделю довести работу в терминале до автоматизма. Без этой части знания теряются на скорости.',
      mock: null,
      chapters: [
        {
          title: 'Экзамен CKA изнутри', domain: null, lab: false,
          goal: 'Понять правила игры: что проверяют, как считают баллы и как распределить 120 минут.',
          test: [0, 0],
          paras: [
            ['Формат экзамена и среда PSI Bridge', 'e2 t6 p4 q6', ['удалённый рабочий стол Linux, терминал и браузер внутри него', 'базовый узел base и хосты задач: ssh <хост> и exit, вложенный ssh не работает', 'требования к компьютеру, камере, комнате; один монитор', 'копирование и вставка в удалённом столе: Ctrl+Shift+C / Ctrl+Shift+V']],
            ['Программа и веса доменов (v1.37)', 'e1 t3 q5', ['пять доменов: 30 + 25 + 20 + 15 + 10 %', 'как читать учебный план CNCF и следить за его изменениями', 'что изменилось в 2025–2026: Helm, Kustomize, Gateway API, CRD и операторы', 'карта «компетенция → глава книги»']],
            ['Как оценивают задачи', 'e3 t4 p5 q6', ['автоматическая проверка итогового состояния кластера', 'частичные баллы: почему важно сделать хотя бы часть', 'не тот хост или не то пространство имён — главная причина потерянных баллов', 'проходной балл 66 % и запас на ошибки']],
            ['Разрешённые ресурсы и закладки', 'e2 r2 t4 p2 q4', ['kubernetes.io/docs и blog, helm.sh/docs, gateway-api.sigs.k8s.io; список сверить перед экзаменом', 'поиск на kubernetes.io/docs разрешён, переходить по внешним результатам — нет', 'справка в окне задачи (Quick Reference)', 'страницы, откуда быстрее всего копировать YAML']],
            ['Стратегия 120 минут', 'e2 r1 t8 p4 k2 q6', ['триаж: лёгкие и дорогие задачи — первыми', 'флажки и возврат к отложенным задачам', 'бюджет времени на задачу: вес × 1,2 минуты', 'проверка результата перед переходом к следующей задаче']],
          ],
        },
        {
          title: 'Рабочее место: kubectl, редактор, терминал', domain: null,
          goal: 'Довести команды до автоматизма: генерировать манифесты за секунды и не ошибаться в отступах.',
          test: [12, 25],
          paras: [
            ['Своя лаборатория: kind, kubeadm на ВМ, killercoda', 'e3 r4 t3 p3 l2 q5', ['kind и minikube — для нагрузок; kubeadm на 3 ВМ — для администрирования', 'Vagrant или Multipass: готовый скрипт стенда (разбор kubeadm — в части VI)', 'снимки ВМ, чтобы «ломать» кластер без страха', 'бесплатные песочницы, например killercoda']],
            ['kubectl: контексты, kubeconfig, алиасы', 'e4 r5 t6 p4 l1 k2 q6', ['kubeconfig: кластеры, пользователи, контексты', 'kubectl config use-context и set-context --current --namespace', 'на экзамене алиас k и автодополнение уже есть; свои: export do="--dry-run=client -o yaml"', 'kubectl explain --recursive вместо поиска в документации']],
            ['Императивно или декларативно', 'e6 r8 t5 p3 l1 k3 q5', ['kubectl run, create, expose — генерация каркаса YAML', 'apply, replace --force, patch, edit: что выбрать', 'kubectl set image, set resources, scale, label, annotate', 'сравнение kubectl diff перед применением']],
            ['Vim и nano для YAML', 'e2 r3 t5 p4 l1 q4', ['минимальный .vimrc: expandtab, shiftwidth=2, number', 'сдвиг блоков, вставка без автоотступа (:set paste)', 'типичные ошибки YAML: табуляция, списки, многострочные строки', 'проверка: kubectl apply --dry-run=server']],
            ['Bash, ssh и права на узлах', 'e3 r4 t5 p3 l1 q5', ['ssh на хост из условия задачи и exit на base после неё', 'на base нет kubectl: всё делается на хосте', 'sudo -i, systemctl, journalctl -u kubelet', 'история, Ctrl+R, перенаправление вывода в файл задачи']],
            ['Вывод: JSONPath, custom-columns, jq, yq', 'e6 r6 t4 p3 l1 k3 q6', ['-o wide, -o yaml, -o name, --show-labels', 'JSONPath: фильтры, range, вывод в столбик', 'custom-columns и --sort-by', 'jq и yq для сложных выборок; запись ответа в файл']],
          ],
        },
      ],
    },
    {
      title: 'Как устроен Kubernetes',
      summary: 'Основа всех доменов: из каких компонентов состоит кластер, где они живут на узлах и как запрос kubectl превращается в работающий контейнер.',
      mock: null,
      chapters: [
        {
          title: 'Архитектура Kubernetes по косточкам', domain: 'arch', cover: [],
          goal: 'Знать, какой компонент за что отвечает и где он живёт на узле, — основа и установки, и диагностики.',
          test: [10, 20],
          paras: [
            ['Control plane: apiserver, etcd, scheduler, controller-manager', 'e4 t3 p2 l1 q8', ['kube-apiserver — единственная дверь к etcd', 'etcd — хранилище состояния кластера', 'kube-scheduler — выбор узла для пода', 'kube-controller-manager и cloud-controller-manager — петли согласования']],
            ['Рабочий узел: kubelet, среда выполнения, kube-proxy', 'e3 t2 p2 l1 q6', ['kubelet: от PodSpec до запущенного контейнера', 'containerd и интерфейс CRI', 'kube-proxy и правила маршрутизации сервисов', 'где лежат конфигурации и журналы каждого компонента']],
            ['Путь запроса: от kubectl до контейнера', 'e3 t2 p1 l1 q6', ['аутентификация → авторизация → допуск (admission) → etcd', 'контроллер создаёт ReplicaSet и поды', 'планировщик назначает узел, kubelet запускает', 'watch: как компоненты узнают об изменениях']],
            ['Статические поды и манифесты control plane', 'e3 r3 t3 p3 l1 k1 q6', ['/etc/kubernetes/manifests и staticPodPath', 'зеркальные поды в API', 'почему правка манифеста перезапускает компонент', 'как создать свой статический под на узле']],
            ['Объекты API: группы, версии, ресурсы', 'e4 r2 t3 p2 q6', ['apiVersion, kind, metadata, spec, status', 'kubectl api-resources и api-versions', 'пространства имён и ресурсы уровня кластера', 'метки, селекторы, аннотации']],
          ],
        },
      ],
    },
    {
      title: 'Нагрузки и планирование',
      summary: 'Домен «Нагрузки и планирование» (15 %): поды, контроллеры, конфигурация, масштабирование и то, как планировщик выбирает узел.',
      mock: [8, 30],
      chapters: [
        {
          title: 'Поды изнутри', domain: 'work', cover: [3],
          goal: 'Писать спецификацию пода с нуля: команды, пробы, ресурсы, несколько контейнеров.',
          test: [10, 25],
          paras: [
            ['Спецификация пода и несколько контейнеров', 'e4 r4 t3 p3 l1 k2 q6', ['общие сеть и тома контейнеров пода', 'init-контейнеры: порядок и назначение', 'нативные sidecar: initContainers с restartPolicy: Always', 'типичные шаблоны: сборщик журналов, прокси']],
            ['Команда, аргументы и переменные окружения', 'e4 r3 t3 p4 k2 q5', ['command и args против ENTRYPOINT и CMD', 'kubectl run … --command -- sh -c', 'env, valueFrom, fieldRef (Downward API)', 'кавычки и экранирование в YAML']],
            ['Пробы: liveness, readiness, startup', 'e4 r3 t3 p4 l1 k2 q6', ['exec, httpGet, tcpSocket, grpc', 'initialDelaySeconds, periodSeconds, failureThreshold', 'что делает kubelet при провале каждой пробы', 'startupProbe для медленного старта']],
            ['Ресурсы и классы QoS', 'e3 r3 t3 p4 l1 k2 q6', ['requests и limits для CPU и памяти', 'Guaranteed, Burstable, BestEffort', 'OOMKilled и троттлинг CPU', 'изменение ресурсов пода на месте (in-place resize, стабильно с v1.35)']],
            ['Жизненный цикл пода', 'e3 t2 p3 q6', ['фазы и условия пода', 'restartPolicy и CrashLoopBackOff', 'хуки postStart и preStop, terminationGracePeriodSeconds', 'kubectl delete --force --grace-period=0: когда можно']],
          ],
        },
        {
          title: 'Контроллеры нагрузок', domain: 'work', cover: [0, 3],
          goal: 'Выбирать подходящий контроллер и управлять выкладкой новых версий.',
          test: [10, 30],
          paras: [
            ['ReplicaSet и Deployment', 'e3 r3 t3 p2 l1 k2 q5', ['как Deployment управляет ReplicaSet', 'kubectl create deployment --replicas', 'масштабирование: kubectl scale', 'метки шаблона и селектор: почему они неизменяемы']],
            ['Плавное обновление и откат', 'e4 r5 t4 p4 l1 k3 q7', ['стратегии RollingUpdate и Recreate', 'maxSurge и maxUnavailable на примере', 'kubectl rollout status, history, undo --to-revision', 'аннотация kubernetes.io/change-cause, pause и resume']],
            ['DaemonSet', 'e2 r2 t2 p3 l1 k1 q5', ['под на каждом узле', 'допуски для узлов control plane', 'стратегия обновления DaemonSet', 'создание DaemonSet из YAML Deployment']],
            ['StatefulSet', 'e2 r2 t2 p3 l1 k1 q5', ['стабильные имена и порядок запуска', 'headless-сервис для StatefulSet (сервисы — в части IV)', 'podManagementPolicy и стратегии обновления', 'отличие от Deployment в задачах экзамена']],
            ['Job и CronJob', 'e3 r3 t3 p3 l1 k2 q6', ['completions, parallelism, backoffLimit', 'activeDeadlineSeconds и ttlSecondsAfterFinished', 'расписание cron и concurrencyPolicy', 'ручной запуск: kubectl create job --from=cronjob/…']],
          ],
        },
        {
          title: 'Конфигурация приложений: ConfigMap и Secret', domain: 'work', cover: [1],
          goal: 'Отделять конфигурацию от образа и передавать её в под всеми способами.',
          test: [8, 20],
          paras: [
            ['ConfigMap', 'e4 r4 t3 p3 l1 k2 q6', ['создание: --from-literal, --from-file, --from-env-file', 'в переменные: env, envFrom', 'в файлы: том configMap, items и subPath (тома подробно — в части V)', 'неизменяемые ConfigMap']],
            ['Secret', 'e4 r4 t4 p4 l1 k2 q6', ['типы: Opaque, kubernetes.io/tls, dockerconfigjson', 'base64 — кодировка, а не шифрование', 'imagePullSecrets', 'права доступа к секретам']],
            ['Обновление конфигурации', 'e2 r3 t3 p3 l1 k1 q5', ['тома обновляются, переменные — нет', 'subPath не получает обновлений', 'kubectl rollout restart', 'хеш конфигурации в аннотации шаблона']],
          ],
        },
        {
          title: 'Масштабирование и самовосстановление', domain: 'work', cover: [2, 3],
          goal: 'Настраивать автомасштабирование и понимать, что делает приложение устойчивым.',
          test: [8, 25],
          paras: [
            ['metrics-server и kubectl top', 'e2 r2 t2 p3 l1 q5', ['конвейер метрик ресурсов', 'установка metrics-server в учебном кластере', 'kubectl top nodes / pods --containers --sort-by']],
            ['HorizontalPodAutoscaler', 'e3 r4 t3 p4 l1 k2 q6', ['autoscaling/v2: метрики и целевые значения', 'kubectl autoscale deployment', 'поведение (behavior): окна стабилизации', 'почему HPA не работает без requests']],
            ['Вертикальное масштабирование', 'e2 r2 t2 p2 q5', ['VerticalPodAutoscaler — обзор и режимы', 'изменение ресурсов пода на месте', 'конфликт HPA и VPA по одной метрике']],
            ['Примитивы самовосстановления', 'e3 r2 t3 p3 l1 k1 q5', ['контроллеры, пробы, restartPolicy', 'PodDisruptionBudget при обслуживании', 'распределение реплик по узлам и зонам', 'чек-лист надёжного Deployment']],
          ],
        },
        {
          title: 'Планирование подов', domain: 'work', cover: [4],
          goal: 'Управлять тем, где запускается под, и ограничивать ресурсы пространства имён.',
          test: [12, 35],
          paras: [
            ['Как работает планировщик', 'e2 t2 p2 q6', ['фильтрация и оценка узлов', 'почему под в Pending: события FailedScheduling', 'несколько планировщиков и schedulerName']],
            ['nodeName и nodeSelector', 'e3 r3 t3 p2 l1 k2 q5', ['метки узлов: kubectl label node', 'nodeSelector — простейшая привязка', 'nodeName: размещение без планировщика', 'встроенные метки kubernetes.io/hostname и др.']],
            ['Привязка к узлам и подам (affinity)', 'e4 r4 t3 p4 l1 k2 q7', ['nodeAffinity: required и preferred', 'операторы In, NotIn, Exists, Gt, Lt', 'podAffinity и podAntiAffinity, topologyKey', 'шаблоны: «по одной реплике на узел»']],
            ['Taint и toleration', 'e4 r4 t3 p4 l1 k3 q6', ['эффекты NoSchedule, PreferNoSchedule, NoExecute', 'kubectl taint nodes … и снятие taint', 'tolerationSeconds', 'taint узлов control plane']],
            ['Распределение по топологии и приоритеты', 'e3 r2 t2 p3 l1 k1 q6', ['topologySpreadConstraints: maxSkew, whenUnsatisfiable', 'PriorityClass и вытеснение', 'системные приоритеты компонентов кластера']],
            ['LimitRange и ResourceQuota', 'e3 r3 t3 p3 l1 k2 q6', ['значения по умолчанию для контейнеров', 'квоты на ресурсы и число объектов', 'почему под не создаётся при квоте без requests', 'kubectl describe quota']],
          ],
        },
      ],
    },
    {
      title: 'Сервисы и сеть',
      summary: 'Домен «Сервисы и сеть» (20 %): сетевая модель, сервисы, DNS, Ingress и Gateway API, сетевые политики.',
      mock: [8, 30],
      chapters: [
        {
          title: 'Сетевая модель Kubernetes', domain: 'net', cover: [0],
          goal: 'Понимать путь пакета между подами и уметь проверить связность руками.',
          test: [8, 20],
          paras: [
            ['Модель: у каждого пода свой IP', 'e2 t2 p2 q6', ['три требования сетевой модели', 'IP пода, IP сервиса, IP узла', 'IPv4, IPv6 и двойной стек (обзор)']],
            ['Как CNI соединяет поды', 'e3 r2 t2 p2 l1 q5', ['пары veth, мосты, маршруты, оверлей', 'путь пакета на одном узле и между узлами', 'ip addr, ip route, nsenter в сетевом пространстве пода']],
            ['kube-proxy: iptables, nftables, IPVS', 'e2 r2 t2 p3 l1 q6', ['режимы kube-proxy и как узнать текущий; IPVS объявлен устаревшим', 'правила для ClusterIP и NodePort', 'conntrack и проблемы с ним']],
            ['Проверка связности из пода', 'e3 r4 t4 p3 l1 k2 q5', ['временный под: kubectl run tmp --rm -it --image=busybox', 'wget, curl, nc, nslookup из пода', 'kubectl port-forward, exec и debug для сети', 'чек-лист «под не видит под»']],
          ],
        },
        {
          title: 'Сервисы', domain: 'net', cover: [2],
          goal: 'Выбирать тип сервиса и находить, почему сервис не отвечает.',
          test: [10, 25],
          paras: [
            ['ClusterIP и эндпоинты', 'e3 r3 t3 p4 l1 k2 q6', ['селектор сервиса и EndpointSlice (API Endpoints устарел)', 'port, targetPort, именованные порты', 'kubectl expose и kubectl create service', 'сервис без селектора и ручные эндпоинты']],
            ['NodePort', 'e2 r3 t2 p3 l1 k2 q5', ['диапазон 30000–32767', 'доступ по IP любого узла', 'задать конкретный nodePort в YAML']],
            ['LoadBalancer', 'e2 r2 t2 p3 l1 q5', ['облачный балансировщик и MetalLB в учебном кластере', 'externalTrafficPolicy: Cluster и Local', 'loadBalancerClass и статус EXTERNAL-IP']],
            ['Headless и ExternalName', 'e2 r2 t2 p2 l1 k1 q5', ['clusterIP: None и DNS-записи подов', 'ExternalName — псевдоним внешнего имени', 'sessionAffinity']],
          ],
        },
        {
          title: 'DNS в кластере: CoreDNS', domain: 'net', cover: [5],
          goal: 'Знать, как поды находят сервисы по имени, и чинить DNS.',
          test: [8, 25],
          paras: [
            ['CoreDNS и Corefile', 'e3 r3 t2 p3 l1 k1 q6', ['Deployment coredns и сервис kube-dns', 'ConfigMap coredns: плагины kubernetes, forward, cache', 'изменение Corefile и плагин reload', 'отдельная зона с пересылкой (forward) на свой DNS-сервер']],
            ['Имена сервисов и подов', 'e4 r2 t3 p3 l1 k2 q6', ['<сервис>.<пространство имён>.svc.cluster.local', 'записи подов и headless-сервисов', '/etc/resolv.conf пода: search и ndots', 'dnsPolicy и dnsConfig']],
            ['Диагностика DNS', 'e3 r4 t3 p3 l1 k2 q5', ['nslookup и dig из временного пода', 'журналы и эндпоинты CoreDNS', 'чек-лист «имя не разрешается»']],
          ],
        },
        {
          title: 'Ingress и Gateway API', domain: 'net', cover: [3, 4],
          goal: 'Публиковать HTTP-приложения наружу через Ingress и через Gateway API.',
          test: [10, 35],
          paras: [
            ['Ingress-контроллер и IngressClass', 'e2 r3 t2 p3 l1 q6', ['ресурс Ingress ничего не делает без контроллера', 'установка контроллера и IngressClass по умолчанию', 'проект ingress-nginx закрыт в марте 2026: другие контроллеры и путь к Gateway API']],
            ['Правила Ingress: хосты, пути, TLS', 'e4 r4 t3 p4 l1 k3 q6', ['pathType: Prefix, Exact, ImplementationSpecific', 'несколько хостов и defaultBackend', 'TLS-секрет и раздел tls', 'kubectl create ingress --rule']],
            ['Gateway API: GatewayClass, Gateway, HTTPRoute', 'e4 r4 t3 p4 l1 k3 q7', ['документация gateway-api.sigs.k8s.io разрешена на экзамене', 'роли: провайдер инфраструктуры, оператор кластера, разработчик', 'слушатели (listeners) Gateway и allowedRoutes', 'HTTPRoute: parentRefs, hostnames, rules, backendRefs', 'статусы и условия: как понять, что маршрут принят']],
            ['Маршрутизация в Gateway API', 'e4 r4 t3 p3 l1 k2 q6', ['совпадение по пути, заголовкам, параметрам запроса', 'веса backendRefs: канареечная выкладка', 'фильтры: перенаправление, переписывание, заголовки', 'TLS на Gateway: terminate и passthrough (обзор)']],
            ['Переход с Ingress на Gateway API', 'e2 r2 t2 p2 l1 k1 q4', ['соответствие полей Ingress и HTTPRoute', 'утилита ingress2gateway (обзор)', 'типичная задача: «перенесите Ingress в HTTPRoute»']],
          ],
        },
        {
          title: 'Сетевые политики', domain: 'net', cover: [1],
          goal: 'Ограничивать трафик между подами и проверять, что политика работает.',
          test: [10, 35],
          paras: [
            ['Модель NetworkPolicy', 'e3 t3 p3 q6', ['по умолчанию всё разрешено', 'политика изолирует выбранные поды', 'политики складываются (объединение разрешений)', 'нужен CNI с поддержкой политик']],
            ['Селекторы: podSelector, namespaceSelector, ipBlock', 'e5 r4 t4 p5 l1 k3 q7', ['один элемент from с двумя селекторами — «И», два элемента — «ИЛИ»', 'метка kubernetes.io/metadata.name у пространства имён', 'ipBlock и except', 'порты и протоколы, диапазоны endPort']],
            ['Входящий и исходящий трафик', 'e4 r4 t3 p4 l1 k3 q6', ['policyTypes: Ingress, Egress', 'исходящий трафик и DNS: не забыть порт 53 UDP и TCP', 'доступ к API-серверу из пода']],
            ['Запрет по умолчанию и проверка политик', 'e3 r4 t3 p3 l1 k2 q5', ['default deny ingress / egress / всё', 'проверка временным подом с нужными метками', 'выбор из нескольких готовых политик ту, что подходит']],
          ],
        },
      ],
    },
    {
      title: 'Хранилище',
      summary: 'Домен «Хранилище» (10 %): тома, PersistentVolume и PersistentVolumeClaim, классы хранения и динамическое выделение.',
      mock: [6, 25],
      chapters: [
        {
          title: 'Тома пода', domain: 'stor', cover: [1],
          goal: 'Подключать к поду временные и узловые тома и понимать их срок жизни.',
          test: [8, 20],
          paras: [
            ['emptyDir и общий том контейнеров', 'e3 r3 t2 p3 l1 k2 q5', ['срок жизни emptyDir', 'medium: Memory и sizeLimit', 'общий том для сайдкара']],
            ['hostPath и тома конфигурации', 'e3 r2 t2 p4 l1 k1 q5', ['hostPath: type и риски', 'тома configMap, secret, projected, downwardAPI', 'subPath и readOnly']],
          ],
        },
        {
          title: 'Постоянное хранилище', domain: 'stor', cover: [0, 1, 2],
          goal: 'Создавать и связывать PV и PVC, настраивать классы хранения.',
          test: [10, 35],
          paras: [
            ['PersistentVolume и PersistentVolumeClaim', 'e4 r4 t3 p5 l1 k3 q7', ['статическое выделение: PV вручную', 'привязка PVC к PV: размер, режим доступа, класс, метки', 'том PVC в поде', 'почему PVC в Pending']],
            ['Режимы доступа и политики возврата', 'e3 r2 t3 p4 l1 k2 q6', ['ReadWriteOnce, ReadOnlyMany, ReadWriteMany, ReadWriteOncePod', 'Retain, Delete (и устаревший Recycle)', 'жизненный цикл PV: Available, Bound, Released', 'как снова использовать Released PV']],
            ['StorageClass и динамическое выделение', 'e4 r4 t3 p4 l1 k3 q7', ['provisioner и parameters', 'класс по умолчанию: аннотация is-default-class', 'volumeBindingMode: WaitForFirstConsumer', 'reclaimPolicy и allowVolumeExpansion']],
            ['Диагностика хранилища', 'e3 r3 t3 p4 l1 k2 q5', ['PVC в Pending: класс, размер, режим доступа, WaitForFirstConsumer', 'том не монтируется: события пода и узла', 'права на файлы тома: fsGroup и securityContext']],
            ['Расширение томов и CSI', 'e2 r2 t2 p3 l1 k1 q5', ['увеличение PVC', 'драйверы CSI в кластере', 'снимки томов (обзор)']],
            ['Хранилище StatefulSet', 'e2 r2 t2 p3 l1 k1 q5', ['volumeClaimTemplates', 'PVC переживают удаление подов', 'persistentVolumeClaimRetentionPolicy']],
          ],
        },
      ],
    },
    {
      title: 'Установка и администрирование кластера',
      summary: 'Домен «Архитектура кластера, установка и настройка» (25 %): подготовка узлов, установка kubeadm, высокая доступность, обновления, etcd, права доступа, Helm, Kustomize, CRD и операторы. Часть идёт после нагрузок, сети и хранилища: здесь они уже знакомы.',
      mock: [8, 30],
      chapters: [
        {
          title: 'Подготовка инфраструктуры', domain: 'arch', cover: [1],
          goal: 'Подготовить узлы так, чтобы kubeadm init прошёл с первого раза.',
          test: [8, 25],
          paras: [
            ['Требования к узлам: ядро, swap, sysctl', 'e2 r4 t3 p4 l1 k1 q6', ['модули overlay и br_netfilter', 'net.ipv4.ip_forward и bridge-nf-call-iptables', 'swap: выключить или разрешить (NodeSwap)', 'cgroup v2: поддержка v1 в kubelet прекращается', 'уникальные hostname, MAC и product_uuid']],
            ['Среда выполнения контейнеров: containerd и CRI', 'e3 r4 t3 p4 l1 k1 q6', ['установка containerd 2.x и config.toml', 'драйвер cgroup systemd у containerd и kubelet', 'crictl: ps, pods, images, logs, inspect', 'сокет CRI; несовпадение драйверов cgroup — частая причина сбоев']],
            ['Пакеты kubeadm, kubelet, kubectl', 'e2 r3 t3 p3 l1 k1 q5', ['репозиторий pkgs.k8s.io: свой для каждой минорной версии', 'фиксация версий: apt-mark hold', 'kubelet в цикле перезапуска до kubeadm init — это нормально', 'проверка версий компонентов']],
            ['Сеть узлов и порты', 'e2 r2 t2 p3 l1 q5', ['6443, 2379–2380, 10250, 10257, 10259, 30000–32767', 'адрес узла и --apiserver-advertise-address', 'диапазоны podCIDR и serviceCIDR не должны пересекаться', 'проверка портов: ss -tlnp, nc']],
          ],
        },
        {
          title: 'Установка кластера kubeadm', domain: 'arch', cover: [2, 4],
          goal: 'Поднять кластер из трёх узлов, подключить сеть и понимать каждый файл, который создал kubeadm.',
          test: [10, 40],
          paras: [
            ['kubeadm init: фазы и файл конфигурации', 'e4 r4 t4 p4 l1 k1 q7', ['фазы init: preflight, certs, kubeconfig, control-plane, etcd, upload-config…', 'ClusterConfiguration и InitConfiguration в YAML', 'kubeadm config print init-defaults', 'что делать после init: admin.conf и kubectl']],
            ['Сетевой плагин (CNI)', 'e3 r3 t3 p3 l1 k1 q6', ['зачем нужен CNI и почему узлы NotReady без него', 'установка Calico, Cilium или Flannel по документации', 'podCIDR плагина и kubeadm', '/etc/cni/net.d и /opt/cni/bin']],
            ['Присоединение узлов: kubeadm join', 'e3 r4 t3 p3 l1 k2 q6', ['токены bootstrap и их срок жизни', 'kubeadm token create --print-join-command', 'discovery-token-ca-cert-hash', 'присоединение второго узла control plane']],
            ['PKI кластера и сертификаты', 'e4 r4 t3 p4 l1 k1 q7', ['/etc/kubernetes/pki: CA, apiserver, etcd, front-proxy', 'kubeadm certs check-expiration и renew', 'openssl x509 -text: как прочитать сертификат', 'что перезапустить после обновления сертификатов']],
            ['Файлы kubeconfig control plane', 'e3 r2 t2 p3 l1 q5', ['admin.conf и super-admin.conf', 'kubelet.conf, controller-manager.conf, scheduler.conf', 'встроенные сертификаты и ссылки на файлы', 'как собрать kubeconfig для нового пользователя']],
            ['Высокодоступный control plane', 'e3 r3 t3 p4 l1 k1 q7', ['etcd на узлах control plane (stacked) и внешний etcd', 'балансировщик и --control-plane-endpoint', 'kubeadm init --upload-certs и join --control-plane', 'кворум etcd: почему 3 и 5 узлов']],
          ],
        },
        {
          title: 'Жизненный цикл кластера', domain: 'arch', cover: [3],
          goal: 'Обновлять кластер без простоя, обслуживать узлы и спасать etcd.',
          test: [10, 40],
          paras: [
            ['Политика версий и допустимое расхождение', 'e2 t3 p3 q6', ['выпуски Kubernetes и срок поддержки', 'version skew: apiserver, kubelet, kubectl', 'обновление строго на одну минорную версию за раз']],
            ['Обновление control plane', 'e3 r4 t4 p4 l1 k2 q6', ['смена репозитория pkgs.k8s.io на новую минорную версию', 'kubeadm upgrade plan и upgrade apply', 'обновление kubelet и kubectl на узле control plane', 'проверка: kubectl get nodes и версии статических подов']],
            ['Обновление рабочих узлов', 'e3 r4 t4 p4 l1 k2 q6', ['kubectl drain --ignore-daemonsets --delete-emptydir-data', 'kubeadm upgrade node на узле', 'перезапуск kubelet и kubectl uncordon', 'порядок: узел за узлом']],
            ['Обслуживание узлов и PodDisruptionBudget', 'e3 r3 t3 p3 l1 k1 q5', ['cordon, drain, uncordon', 'PDB: minAvailable и maxUnavailable', 'почему drain «зависает» и как это увидеть', 'удаление узла из кластера и kubeadm reset']],
            ['Резервная копия etcd', 'e3 r4 t5 p5 l1 k2 q7', ['etcdctl snapshot save: адрес, cacert, cert, key', 'где взять пути сертификатов: манифест etcd', 'etcdutl snapshot status', 'регулярные копии и проверка их целостности']],
            ['Восстановление etcd', 'e3 r4 t5 p6 l1 k2 q7', ['etcdutl snapshot restore --data-dir', 'правка hostPath data-dir в манифесте etcd', 'ожидание перезапуска и проверка состояния', 'восстановление в кластере из нескольких узлов etcd']],
          ],
        },
        {
          title: 'Доступ к кластеру и RBAC', domain: 'arch', cover: [0],
          goal: 'Выдавать ровно те права, что нужны, и уметь проверить, у кого какие права есть.',
          test: [10, 30],
          paras: [
            ['Аутентификация: сертификаты и токены', 'e3 r2 t2 p3 l1 q6', ['пользователи вне Kubernetes, ServiceAccount — внутри', 'клиентские сертификаты: CN — имя, O — группа', 'токены ServiceAccount и OIDC (обзор)', 'анонимные запросы']],
            ['Выпуск сертификата пользователю через CSR API', 'e2 r3 t3 p4 l1 k2 q5', ['openssl genrsa и req', 'объект CertificateSigningRequest, signerName, usages', 'kubectl certificate approve и выдача сертификата', 'kubeconfig нового пользователя']],
            ['Role, ClusterRole и привязки', 'e5 r5 t4 p4 l1 k3 q7', ['правила: apiGroups, resources, verbs, resourceNames', 'RoleBinding к ClusterRole — права в одном пространстве имён', 'kubectl create role / clusterrole / rolebinding императивно', 'подресурсы: pods/log, pods/exec, deployments/scale']],
            ['ServiceAccount и права приложений', 'e3 r3 t3 p3 l1 k2 q6', ['ServiceAccount по умолчанию и свой', 'serviceAccountName в поде, automountServiceAccountToken', 'проецируемые токены с ограниченным сроком', 'kubectl create token']],
            ['Проверка прав: auth can-i и --as', 'e3 r3 t3 p2 l1 k1 q5', ['kubectl auth can-i --list', '--as=user и --as=system:serviceaccount:ns:name', 'поиск привязок по субъекту', 'kubectl auth whoami']],
            ['Встроенные и агрегированные роли, контроль допуска', 'e2 r1 t2 p2 q5', ['cluster-admin, admin, edit, view', 'aggregationRule и метки агрегации', 'контроллеры допуска (admission) — обзор', 'ValidatingAdmissionPolicy — правила на CEL (обзор)']],
          ],
        },
        {
          title: 'Helm, Kustomize, CRD и операторы', domain: 'arch', cover: [5, 6, 7],
          goal: 'Ставить компоненты кластера пакетами, понимать расширение API и интерфейсы CNI, CSI, CRI.',
          test: [10, 30],
          paras: [
            ['Helm: репозитории, релизы, values', 'e4 r6 t4 p4 l1 k2 q7', ['документация helm.sh разрешена на экзамене', 'helm repo add / update / search', 'helm install, upgrade --install, rollback, uninstall', 'values.yaml, --set, helm show values', 'helm template и helm list -A']],
            ['Kustomize: база и наложения', 'e4 r5 t3 p3 l1 k2 q6', ['kustomization.yaml: resources, namePrefix, labels (commonLabels устарел)', 'патчи: strategic merge и JSON 6902', 'configMapGenerator и secretGenerator', 'kubectl kustomize и kubectl apply -k']],
            ['CRD: собственные ресурсы API', 'e3 r3 t2 p2 l1 k1 q6', ['CustomResourceDefinition: группа, версии, схема', 'kubectl get crd и explain для своих ресурсов', 'создание и чтение объектов CRD', 'область видимости: Namespaced или Cluster']],
            ['Операторы: установка и настройка', 'e3 r3 t2 p3 l1 k1 q5', ['паттерн оператора: CRD + контроллер', 'установка оператора манифестом и через Helm (cert-manager как пример)', 'настройка через собственный ресурс', 'где искать журналы и состояние оператора']],
            ['Интерфейсы расширения: CNI, CSI, CRI', 'e2 t2 p2 q6', ['что стандартизирует каждый интерфейс', 'где на узле лежат плагины и сокеты', 'драйвер CSI и CSIDriver', 'как узнать, какой CNI и какой runtime стоит в кластере']],
          ],
        },
      ],
    },
    {
      title: 'Диагностика неисправностей',
      summary: 'Самый тяжёлый домен — 30 % экзамена. Метод поиска причины, сломанные приложения, control plane, узлы, сеть и наблюдение за ресурсами.',
      mock: [10, 40],
      chapters: [
        {
          title: 'Метод диагностики', domain: 'trbl', cover: [],
          goal: 'Иметь один порядок действий для любой поломки, а не перебор команд наугад.',
          test: [8, 20],
          paras: [
            ['Алгоритм: от симптома к причине', 'e3 t4 p3 q6', ['сверху вниз: сервис → под → контейнер → узел → control plane', 'что изменилось последним', 'одна гипотеза — одна проверка', 'как не сломать сильнее']],
            ['События, describe, журналы', 'e4 r4 t4 p3 l1 k2 q6', ['kubectl get events --sort-by=.lastTimestamp, -A', 'kubectl describe: что читать в первую очередь', 'kubectl logs -c, --previous, -f, --tail, -l', 'журналы всех контейнеров пода']],
            ['kubectl debug и временные контейнеры', 'e3 r4 t3 p2 l1 k1 q5', ['временный (ephemeral) контейнер в работающем поде', 'копия пода с другим образом или командой', 'kubectl debug node/… и chroot /host']],
          ],
        },
        {
          title: 'Сломанные приложения', domain: 'trbl', cover: [3, 4],
          goal: 'Быстро чинить поды, которые не запускаются, падают или недоступны.',
          test: [12, 40],
          paras: [
            ['Под в Pending', 'e4 r3 t3 p3 l1 k2 q5', ['нет ресурсов, taint, affinity, квота', 'PVC не связан', 'nodeName на несуществующий узел']],
            ['ImagePullBackOff, CrashLoopBackOff, OOMKilled', 'e5 r4 t4 p4 l1 k3 q7', ['ошибка имени или тега образа, приватный реестр', 'падение процесса: код выхода и --previous', 'проваленная liveness-проба', 'превышение лимита памяти']],
            ['Сервис не отвечает', 'e4 r4 t4 p4 l1 k3 q6', ['пустые эндпоинты: селектор и метки', 'неверный targetPort', 'не готовые поды (readiness)', 'NetworkPolicy блокирует трафик']],
            ['Ошибки конфигурации: нет ConfigMap, Secret или тома', 'e3 r3 t3 p4 l1 k2 q5', ['CreateContainerConfigError и что он значит', 'том не монтируется: PVC, права, путь', 'init-контейнер не завершается']],
            ['Потоки вывода контейнеров', 'e3 r3 t3 p3 l1 k2 q5', ['stdout и stderr — журналы контейнера', '/var/log/pods и /var/log/containers на узле', 'crictl logs, когда API недоступен', 'сайдкар для журнала, который пишется в файл']],
          ],
        },
        {
          title: 'Сломанный control plane', domain: 'trbl', cover: [1],
          goal: 'Поднимать API-сервер, планировщик и контроллеры, когда kubectl уже не работает.',
          test: [10, 40],
          paras: [
            ['API-сервер не отвечает', 'e4 r4 t4 p4 l1 k2 q6', ['опечатка в манифесте статического пода', 'crictl ps -a и crictl logs', 'journalctl -u kubelet: почему под не стартует', 'неверные пути сертификатов и адрес etcd']],
            ['Планировщик и controller-manager', 'e3 r3 t3 p3 l1 k2 q5', ['поды в Pending у всех — сломан планировщик', 'реплики не создаются — сломан controller-manager', 'проверка kubectl get pods -n kube-system']],
            ['etcd и сертификаты', 'e3 r3 t3 p3 l1 k1 q5', ['etcd не стартует: data-dir, порты, сертификаты', 'истёкшие сертификаты', 'проверка: etcdctl endpoint health']],
          ],
        },
        {
          title: 'Узлы и kubelet', domain: 'trbl', cover: [0],
          goal: 'Возвращать узлы в Ready и находить, что мешает kubelet.',
          test: [10, 40],
          paras: [
            ['Узел NotReady', 'e4 r4 t4 p4 l1 k3 q6', ['systemctl status kubelet и journalctl -u kubelet', 'kubelet остановлен или выключен в автозапуске', 'нет связи с API-сервером', 'условия узла: MemoryPressure, DiskPressure, PIDPressure']],
            ['Конфигурация kubelet', 'e3 r3 t3 p4 l1 k2 q5', ['/var/lib/kubelet/config.yaml: настройки kubelet', '/etc/kubernetes/kubelet.conf и сертификаты клиента', 'drop-in файлы systemd и kubeadm-flags.env', 'неверный путь к бинарнику или CA']],
            ['Среда выполнения, CNI и kube-proxy на узле', 'e3 r3 t3 p3 l1 k2 q5', ['containerd остановлен', 'нет конфигурации CNI', 'kube-proxy в CrashLoopBackOff', 'диск и inode заполнены']],
          ],
        },
        {
          title: 'Диагностика сети и сервисов', domain: 'trbl', cover: [4],
          goal: 'Находить, на каком звене рвётся путь запроса: имя, сервис, эндпоинты, политика, под.',
          test: [10, 40],
          paras: [
            ['Сквозная проверка: DNS → сервис → эндпоинты → под', 'e4 r4 t4 p3 l1 k2 q6', ['один и тот же порядок для любой сетевой поломки', 'проверка с узла и из временного пода', 'запись хода проверки, чтобы не ходить по кругу']],
            ['Сломанный CoreDNS', 'e3 r3 t3 p3 l1 k2 q5', ['поды coredns не запущены или без эндпоинтов', 'ошибка в Corefile', 'неверный адрес DNS у kubelet (clusterDNS)']],
            ['kube-proxy и правила сервисов', 'e3 r3 t3 p3 l1 k2 q5', ['kube-proxy не работает на узле', 'iptables-save | grep и nft list ruleset', 'ClusterIP отвечает с одного узла и молчит с другого']],
            ['NetworkPolicy блокирует трафик: как доказать', 'e3 r3 t3 p3 l1 k2 q5', ['список политик, выбирающих под', 'проверка «до» и «после» временной политики', 'забытый DNS в egress']],
            ['Ingress и Gateway: 404, 503 и неверный бэкенд', 'e3 r3 t3 p4 l1 k2 q5', ['нет IngressClass или контроллера', 'HTTPRoute не принят: parentRefs и allowedRoutes', 'неверное имя сервиса или порта в бэкенде']],
          ],
        },
        {
          title: 'Наблюдение за ресурсами', domain: 'trbl', cover: [2],
          goal: 'Находить самые «тяжёлые» поды и узлы и записывать ответ в нужном формате.',
          test: [8, 20],
          paras: [
            ['kubectl top и сортировка', 'e3 r4 t3 p3 l1 k3 q5', ['top pods -A --sort-by=cpu|memory', 'top pods --containers', 'выбор пода по метке и запись имени в файл']],
            ['Ёмкость узлов и распределённые ресурсы', 'e3 r3 t2 p2 l1 k1 q5', ['Capacity и Allocatable', 'Allocated resources в describe node', 'почему узел «полон», хотя загрузка низкая']],
            ['Ответ в файл: форматы задач', 'e3 r4 t4 p4 k3 q4', ['записать имя, число, список — ровно как просят', 'JSONPath и custom-columns для ответа', 'проверка содержимого файла перед сдачей']],
          ],
        },
        {
          title: 'Практикум: сломанный кластер', domain: 'trbl', cover: [0, 1, 4],
          goal: 'Пройти сорок поломок четырёх видов, пока поиск причины не станет привычкой.',
          test: [12, 60],
          paras: [
            ['Десять поломок приложений', 'e2 t3 p3 l1 k10 q3', ['образы, пробы, ресурсы, конфигурация', 'каждая — с таймером и разбором', 'журнал: симптом → причина → команда']],
            ['Десять поломок control plane', 'e2 t3 p3 l1 k10 q3', ['манифесты статических подов, сертификаты, etcd', 'восстановление без работающего kubectl', 'проверка после починки']],
            ['Десять поломок узлов', 'e2 t3 p3 l1 k10 q3', ['kubelet, containerd, CNI, диск', 'systemd и журналы', 'возврат узла в Ready']],
            ['Десять поломок сети', 'e2 t3 p3 l1 k10 q3', ['DNS, сервисы, политики, Ingress и Gateway', 'поиск сломанного звена', 'проверка из пода и с узла']],
          ],
        },
      ],
    },
    {
      title: 'Финишная прямая',
      summary: 'Скорость, стратегия, четыре пробных экзамена в формате настоящего и разбор ошибок. Здесь знания превращаются в баллы.',
      mock: null,
      chapters: [
        {
          title: 'Тренировка скорости и стратегия', domain: null,
          goal: 'Решать типовую задачу за 4–6 минут и не терять баллы на мелочах.',
          test: [20, 60],
          paras: [
            ['Типовые формулировки задач', 'e6 t4 p4 k6 q4', ['«создайте», «исправьте», «найдите и запишите»', 'как найти в условии хост, пространство имён, имена', 'скрытые требования: метки, порты, файл ответа']],
            ['Тренировки на время', 'r4 t5 p2 k20 q3', ['20 задач по 5 минут: повторять до автоматизма', 'секундомер и журнал своих результатов', 'слабые темы — в повторение']],
            ['Самопроверка решения', 'e3 r3 t5 p4 q4', ['kubectl get / describe после каждой задачи', 'проверка доступа: auth can-i, временный под', 'сверка с условием по пунктам']],
            ['День экзамена', 't10 p6 q3', ['чек-лист накануне и за час', 'проверка системы PSI заранее', 'что делать, если среда зависла', 'после экзамена: результат, пересдача']],
          ],
        },
        {
          title: 'Пробные экзамены', domain: null,
          goal: 'Пройти четыре полноценных экзамена в формате настоящего и две сессии killer.sh.',
          test: [0, 0],
          paras: [
            ['Пробный экзамен 1 — базовый', 'k17 q2', ['17 задач, 120 минут, все пять доменов по весам', 'проходной порог 66 %', 'разбор каждой задачи']],
            ['Пробный экзамен 2 — диагностический', 'k17 q2', ['упор на диагностику: 6 задач из 17', 'сломанные control plane и узлы', 'разбор и карта слабых мест']],
            ['Пробный экзамен 3 — «как настоящий»', 'k17 q2', ['ровно по весам доменов v1.37', 'жёсткий таймер, без подсказок', 'разбор и план добивки']],
            ['Пробный экзамен 4 — с запасом сложности', 'k17 q2', ['задачи сложнее экзаменационных', 'Helm, Kustomize, Gateway API, CRD, etcd', 'финальная оценка готовности']],
            ['Симулятор killer.sh: две сессии', 't6 p3 q2', ['когда запускать: после пробного экзамена 2 и за 3–4 дня до экзамена', 'почему симулятор сложнее экзамена', 'как пользоваться 36 часами доступа']],
            ['Разбор ошибок и план добивки', 'r3 t5 q3', ['журнал ошибок по доменам', 'повтор глав по слабым местам', 'критерий готовности: два пробных экзамена подряд выше 80 %']],
          ],
        },
      ],
    },
  ],
  appendices: [
    ['Шпаргалка kubectl', 'Команды по доменам экзамена на двух страницах: создание, вывод, правка, диагностика.'],
    ['Генерация манифестов однострочниками', 'kubectl run, create, expose с --dry-run=client -o yaml для каждого объекта экзамена.'],
    ['Закладки документации', 'Страницы kubernetes.io, helm.sh и gateway-api.sigs.k8s.io, откуда быстрее всего копировать YAML: по одной на каждую компетенцию.'],
    ['Vim, Bash и терминал', '.vimrc, алиасы, автодополнение, ssh и sudo в экзаменационной среде.'],
    ['Пути и файлы узла', '/etc/kubernetes, /var/lib/kubelet, /etc/cni, /var/log/pods — где что лежит.'],
    ['Глоссарий русско-английский', 'Термины книги с английским оригиналом, как они звучат в условиях экзамена.'],
    ['Ответы на контрольные вопросы', 'Ответы ко всем вопросам после параграфов и решения контрольных работ глав.'],
    ['Журнал изменений программы', 'Что менялось в учебном плане CKA и с какой версии Kubernetes; как обновлять книгу.'],
  ],
};
