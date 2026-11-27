import path from "node:path";
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";

const GRPC_PORT = Number(process.env.GRPC_PORT ?? 50051);

const definicion = protoLoader.loadSync(path.join(__dirname, "../proto/inventario.proto"), {
  keepCase: true,
  defaults: true,
});
const paquete = grpc.loadPackageDefinition(definicion) as any;

interface SolicitudStock {
  sku: string;
}

interface Stock {
  sku: string;
  disponible: number;
}

const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function iniciarGrpc(stock: Map<string, number>, retardoMs: number) {
  async function consultarStock(
    call: grpc.ServerUnaryCall<SolicitudStock, Stock>,
    callback: grpc.sendUnaryData<Stock>,
  ) {
    if (retardoMs > 0) await esperar(retardoMs);
    const sku = call.request.sku;
    const disponible = stock.get(sku);
    if (disponible === undefined) {
      callback({ code: grpc.status.NOT_FOUND, details: "sku no encontrado " + sku });
      return;
    }
    callback(null, { sku, disponible });
  }

  const servidor = new grpc.Server();
  servidor.addService(paquete.inventario.Inventario.service, {
    ConsultarStock: consultarStock,
  });
  servidor.bindAsync(`0.0.0.0:${GRPC_PORT}`, grpc.ServerCredentials.createInsecure(), (err) => {
    if (err) throw err;
    console.log("gRPC de inventario escuchando en el puerto: " + GRPC_PORT);
  });
}
