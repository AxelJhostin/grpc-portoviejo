const inicial = Number(process.env.STOCK_INICIAL ?? 25);
const sku = process.env.SKU ?? 'HERNANDEZ-USB';
async function main() {
    const [stock, pedidos] = await Promise.all([
        fetch(`http://localhost:3001/stock/${encodeURIComponent(sku)}`).then(r=>{if(!r.ok)throw new Error('No se pudo consultar stock');return r.json();}),
        fetch('http://localhost:3000/pedidos').then(r=>{if(!r.ok)throw new Error('No se pudo consultar pedidos');return r.json();}),
    ]);
    const unidades = pedidos.filter(p=>p.sku===sku).reduce((n,p)=>n+p.cantidad,0);
    console.table([{sku,stockInicial:inicial,stockActual:stock.disponible,unidadesEnPedidos:unidades,fantasma:inicial-stock.disponible-unidades}]);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
