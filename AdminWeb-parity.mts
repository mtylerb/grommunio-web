import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
function admin(streetaddress: string, locality: string, country: string) {
const poBoxLine = /^\s*(?:P\.?\s*O\.?\s+Box|Post\s+Office\s+Box)\s+#?\s*\d+[A-Z]?\s*$/i;
const streetLines: string[] = typeof streetaddress === "string" ? streetaddress.split(/\r?\n/) : [];
const hasCanadianPoBox = country === "Canada" && streetLines.some(line => poBoxLine.test(line));
const physicalStreet = hasCanadianPoBox
  ? streetLines.filter(line => !poBoxLine.test(line)).map(line => line.trim()).filter(Boolean).join(", ")
  : streetaddress;
const mapLocation = hasCanadianPoBox && !physicalStreet
  ? ""
  : physicalStreet || locality || country ? `${physicalStreet || ""} ${locality || ""} ${country || ""}` : "";
return mapLocation;
}
const ctx={Grommunio:{core:{},plugins:{maps:{}},onReady(){}}, Ext:{namespace(){},reg(){},extend:(_,p)=>p}};
vm.runInNewContext(readFileSync(process.argv[2],'utf8'),ctx);
let count=0;
for(const country of ['Canada','CA','CAN','canada','Australia','']) {
 for(const line of ['PO Box 42',' P. O. Box # 7a ','Post  Office Box 37','POBox 2','PO Box 8 STN A','PO Box 2, 10 Main St','Box 44','PO Box8']) {
  for(const street of [line,line+'\n10 Main St','Apt 5\r\n'+line+'\r\n 10 Main St ']) {
   const locality='Olds AB t4h1p3';
   assert.equal(ctx.Grommunio.plugins.maps.MapsTab.mapQuery([street,locality,country].join(' '),street,locality,country),admin(street,locality,country));
   count++;
  }
 }
}
console.log(count,'Admin Web parity comparisons passed');
