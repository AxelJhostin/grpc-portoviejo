import express, {Request, Response} from "express";
import {randomUUID} from "node:crypto";
import {contarPrimos} from "./calculo";
import {Worker} from "node:worker_threads";
import path from "node:path"
import { aHttp, llamarConReintento } from "./inventario-grpc";

const PORT= Number(process.env.PORT?? 3000);
const INVENTARIO_URL= process.env.INVENTARIO_URL ?? "http://localhost:3001";
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS ?? 2000);
const REPORTE_N =Number(process.env.REPORTE_N?? 8_000_000)

interface Pedido {
    id: string;
    sku: string;
    cantidad: number;
    creadoEn: string;
}

const pedidos: Pedido []=[];
const pedidosPorClave = new Map<string, Pedido>();
const enProceso = new Set<string>();
const app= express();
app.use(express.json());

app.get ("/health",(_req: Request, res: Response) =>{

    res.json({status:"ok",servicio: "pedidos"});
});

app.get("/pedidos",(_req: Request, res: Response) =>{

    res.json(pedidos);

});

app.post("/pedidos", async (req: Request, res: Response) => {
    const {sku, cantidad} = req.body ?? {};
    if (typeof sku !== "string" || !Number.isInteger(cantidad) || cantidad <= 0) {
        res.status(400).json({error: "sku y cantidad entera mayor que 0 son requeridos"});
        return;
    }

    const clave = req.get("Idempotency-Key")?.trim() || randomUUID();
    const anterior = pedidosPorClave.get(clave);
    if (anterior) {
        if (anterior.sku !== sku || anterior.cantidad !== cantidad) {
            console.warn(`[pedidos] clave=${clave} conflicto local: otros datos, HTTP 422`);
            res.status(422).json({error: "CLAVE_REUTILIZADA", motivo: "La clave ya se usó con otro sku o cantidad"});
            return;
        }
        console.log(`[pedidos] clave=${clave} pedido=${anterior.id} repetido, HTTP 201`);
        res.setHeader("Idempotent-Replayed", "true");
        res.status(201).json(anterior);
        return;
    }
    if (enProceso.has(clave)) {
        console.warn(`[pedidos] clave=${clave} en proceso, HTTP 409`);
        res.status(409).json({error: "PEDIDO_EN_PROCESO", motivo: "Ya hay un pedido en proceso con esta clave"});
        return;
    }

    // Se marca antes de esperar la respuesta de Inventario.
    enProceso.add(clave);
    const inicio = performance.now();
    console.log(`[pedidos] clave=${clave} iniciando ${cantidad} de ${sku}`);
    try {
        await llamarConReintento("Reservar", {sku, cantidad, clave});
        const pedido: Pedido = {id: randomUUID(), sku, cantidad, creadoEn: new Date().toISOString()};
        pedidos.push(pedido);
        pedidosPorClave.set(clave, pedido);
        console.log(`[pedidos] clave=${clave} pedido=${pedido.id} creado, HTTP 201`);
        res.status(201).json(pedido);
    } catch (error) {
        const duracionMs = Math.round(performance.now() - inicio);
        const {status, cuerpo} = aHttp(error);
        console.error(`[pedidos] clave=${clave} ${cuerpo.error}: ${cuerpo.motivo}, HTTP ${status}`);
        res.status(status).json({...cuerpo, duracionMs});
    } finally {
        enProceso.delete(clave);
    }
});

    function leerN(req: Request):number{
        const n = Number(req.query.n ?? REPORTE_N);
        return Number.isInteger(n) && n>0 && n<=50_000_000 ? n : REPORTE_N;
    };

app.get("/reporte/bloqueante",(req: Request, res: Response )=>{
    const n= leerN(req);
    const inicio= performance.now();
    const primos= contarPrimos(n);
    const duracionMs=Math.round(performance.now()-inicio);
    res.json({modo:"bloqueando",n, primos, duracionMs});
});

function contarPrimosenWorker(n:number): Promise<number>{

    return new Promise (( resolve,reject)=>{
            const archivo = path.join (__dirname, "worker-reporte.js");
            const w= new Worker(archivo, {workerData:{n}});
        w.once("message",(primos: number) => resolve(primos) );
        w.once("error",reject);

        });

};

app.get("/reporte/worker", async (req: Request, res: Response )=>{
 const n= leerN(req);
    const inicio= performance.now();
    const primos= await contarPrimosenWorker(n);
    const duracionMs=Math.round(performance.now()-inicio);
    res.json({modo:"worker",n, primos, duracionMs});

});

app.listen(PORT,()=>{

console.log("servivio de pedidos escuchando en el puerto: "+PORT+ " inventario: "+INVENTARIO_URL+ " timeout: "+TIMEOUT_MS+"ms");

});

