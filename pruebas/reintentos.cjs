// Compilar ambos servicios antes de ejecutar: node pruebas/reintentos.cjs
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const net = require('node:net');
const path = require('node:path');
const procesos = [];
const esperar = ms => new Promise(r => setTimeout(r, ms));
async function puerto() {
    const s = net.createServer().listen(0, '127.0.0.1');
    await once(s, 'listening'); const p = s.address().port;
    await new Promise(r => s.close(r)); return p;
}
async function iniciar(servicio, env) {
    const p = spawn(process.execPath, ['dist/index.js'], {
        cwd: path.resolve(servicio), env: {...process.env, ...env}, stdio: 'pipe',
    });
    procesos.push(p); p.salida = '';
    p.stdout.on('data', b => p.salida += b); p.stderr.on('data', b => p.salida += b);
    for (let i = 0; i < 150; i++) {
        if (p.exitCode !== null) throw new Error(p.salida);
        try { if ((await fetch(`http://127.0.0.1:${env.PORT}/health`)).ok) return p; } catch {}
        await esperar(30);
    }
    throw new Error('No arrancó ' + servicio);
}
async function main() {
    const ip = await puerto(), pp = await puerto(), gp = await puerto();
    const inv = await iniciar('inventario',{PORT:String(ip),GRPC_PORT:String(gp),RETARDO_MS:'30'});
    const ped = await iniciar('pedidos',{PORT:String(pp),INVENTARIO_GRPC:`127.0.0.1:${gp}`,TIMEOUT_MS:'2000'});
    async function api(port, ruta, body, clave) {
        const r = await fetch(`http://127.0.0.1:${port}${ruta}`,body === undefined ? {} : {
            method:'POST',headers:{'Content-Type':'application/json',...(clave===undefined?{}:{'Idempotency-Key':clave})},body:JSON.stringify(body),
        });
        return {status:r.status,body:await r.json(),replayed:r.headers.get('Idempotent-Replayed')};
    }
    const compra=(cantidad,clave='hernandez-001',sku='HERNANDEZ-USB')=>api(pp,'/pedidos',{sku,cantidad},clave);
    await api(ip,'/caos?lentas=3',{});
    assert.equal((await compra(5)).status,504);
    assert.equal((await api(pp,'/pedidos')).body.length,0);
    assert.equal((await api(ip,'/stock/HERNANDEZ-USB')).body.disponible,20);
    await esperar(1100); // Deja terminar también la última llamada que agotó el plazo.
    await api(ip,'/caos?lentas=0',{});
    const remoto = await compra(7);
    assert.equal(remoto.status,422); assert.equal(remoto.body.error,'ALREADY_EXISTS');
    assert.ok(ped.salida.includes('ALREADY_EXISTS'));
    const original = await compra(5); assert.equal(original.status,201);
    const antes = inv.salida;
    const repetido = await compra(5);
    assert.equal(repetido.status,201); assert.equal(repetido.replayed,'true');
    assert.deepEqual(repetido.body,original.body);
    assert.equal((await compra(7)).status,422);
    assert.equal((await compra(5,'hernandez-001','MOUSE-USB')).status,422);
    await esperar(50); assert.equal(inv.salida,antes,'Una repetición o conflicto local no debe llamar a Inventario');
    console.log('OK secuencia 4.1-4.5: 504, 422 remoto, recuperación 201, replay y 422 local');
    await api(ip,'/caos?lentas=1',{});
    const primero = compra(1,'hernandez-002'); await esperar(100);
    assert.equal((await compra(1,'hernandez-002')).status,409);
    assert.equal((await primero).status,201);
    await esperar(1100);
    const stock=(await api(ip,'/stock/HERNANDEZ-USB')).body.disponible;
    const lista=(await api(pp,'/pedidos')).body;
    const unidades=lista.filter(p=>p.sku==='HERNANDEZ-USB').reduce((n,p)=>n+p.cantidad,0);
    assert.deepEqual({stock,unidades,fantasma:25-stock-unidades},{stock:19,unidades:6,fantasma:0});
    console.log('OK doble clic y cuadre: stock 19, pedidos 6, fantasma 0');
    // Sin encabezado y con encabezado vacío se generan claves distintas.
    const a=await api(pp,'/pedidos',{sku:'MOUSE-USB',cantidad:1});
    const b=await api(pp,'/pedidos',{sku:'MOUSE-USB',cantidad:1});
    const c=await compra(1,'   ','MOUSE-USB');
    assert.equal(a.status,201);assert.equal(b.status,201);assert.equal(c.status,201);
    assert.notEqual(a.body.id,b.body.id);assert.notEqual(b.body.id,c.body.id);
    const limpia=await compra(1,'  hernandez-espacios  ','MOUSE-USB');
    const otra=await compra(1,'hernandez-espacios','MOUSE-USB');
    assert.deepEqual(limpia.body,otra.body);assert.equal(otra.replayed,'true');
    console.log('OK encabezado ausente, vacío y con espacios');
    assert.equal((await compra(1,'hernandez-recuperar','NO-EXISTE')).status,404);
    assert.equal((await compra(1,'hernandez-recuperar','MOUSE-USB')).status,201);
    assert.equal((await compra(0,'hernandez-invalida')).status,400);
    assert.equal((await compra(1.5,'hernandez-invalida')).status,400);
    assert.equal((await compra(999,'hernandez-sin-stock')).status,409);
    for (const modo of ['worker','bloqueante']) {
        const r=await api(pp,`/reporte/${modo}?n=100`);assert.equal(r.status,200);assert.equal(r.body.primos,25);
    }
    console.log('OK liberación tras error, validaciones y reportes anteriores');
    // Inventario también rechaza cambiar el SKU de una reserva que Pedidos no conoce.
    const {createRequire}=require('node:module');
    const req=createRequire(path.resolve('inventario/package.json'));
    const grpc=req('@grpc/grpc-js'),loader=req('@grpc/proto-loader');
    const pkg=grpc.loadPackageDefinition(loader.loadSync('inventario/proto/inventario.proto',{defaults:true}));
    const cli=new pkg.inventario.Inventario(`127.0.0.1:${gp}`,grpc.credentials.createInsecure());
    try {
        await new Promise((resolve,reject)=>cli.Reservar({sku:'MOUSE-USB',cantidad:1,clave:'hernandez-directa'},(e,r)=>e?reject(e):resolve(r)));
        const r=await compra(1,'hernandez-directa','HERNANDEZ-USB');
        assert.equal(r.status,422);assert.equal(r.body.error,'ALREADY_EXISTS');
    } finally {cli.close();}
    console.log('OK protección de Inventario al cambiar SKU con la misma clave');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
    for(const p of procesos.reverse()) if(p.exitCode===null && p.signalCode===null){const fin=once(p,'exit');p.kill();await fin;}
});
