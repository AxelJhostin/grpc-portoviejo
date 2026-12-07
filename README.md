# Axel was Here
# Pedidos con reintentos

La rama de trabajo es `reintentos`. Pedidos recibe la clave en `Idempotency-Key` y la mantiene durante los tres intentos de reservar por gRPC.

## Local

En una terminal:

```sh
cd inventario
npm ci
npm run build
npm start
```

En otra:

```sh
cd pedidos
npm ci
npm run build
npm start
```

Puertos: Pedidos 3000, Inventario HTTP 3001 y gRPC 50051. El plazo por intento es de 2000 ms (`TIMEOUT_MS`); Inventario tarda normalmente 1000 ms (`RETARDO_MS`). Los pedidos y las reservas se guardan en memoria y se pierden al reiniciar.

## Prueba en Postman

Importar `postman/grpc-pedidos.postman_collection.json` y abrir la carpeta `Reintentos - Hernandez`. Reiniciar ambos servicios antes de comenzar la secuencia local.

- `POST /caos?lentas=3` retrasa las próximas tres llamadas a Reservar.
- Con `hernandez-001`, pedir 5 HERNANDEZ-USB: 504.
- Quitar el caos y pedir 7 con la misma clave: 422 desde Inventario (`ALREADY_EXISTS`).
- Pedir 5 con la misma clave: 201. Repetir: el mismo pedido con `Idempotent-Replayed: true`.
- Pedir 7 con esa clave: 422 desde Pedidos.
- Activar `lentas=1` y enviar un pedido de 1 con `hernandez-002` desde dos pestañas: segundo envío 409 y primero 201.

`HERNANDEZ-USB` empieza con 25 unidades. Al terminar, quedan 19 y hay pedidos por 6 unidades. El fantasma se calcula como `inicial - actual - unidades en pedidos` y debe ser 0.

## Docker

Detener primero los servicios locales para liberar los puertos.

```sh
docker compose up --build -d --wait
```

Enviar un pedido normal antes de pausar Inventario. La carpeta de Postman incluye las solicitudes de Docker con claves diferentes de las locales.

```sh
docker compose pause inventario
```

Enviar un pedido nuevo y, tras esperar 5 segundos, ejecutar:

```sh
docker compose unpause inventario
```

Si hubo error, reenviar la misma clave. No reiniciar Inventario entre los envíos. Según el momento en que llegue la respuesta, el tercer intento puede completar el pedido antes de agotar su plazo.

```sh
docker compose logs inventario
```

## Verificación

Desde la raíz, después de compilar:

```sh
node pruebas/reintentos.cjs
node pruebas/cuadre.cjs
```

La primera prueba usa puertos libres, crea sus propios procesos y los cierra al terminar. La segunda consulta los servicios en 3000 y 3001 sin modificar sus datos.

Las capturas y los registros de las pruebas están en `evidencia/reintentos/`. El informe está en `output/pdf/`. No se han creado commits ni se ha publicado la rama.
