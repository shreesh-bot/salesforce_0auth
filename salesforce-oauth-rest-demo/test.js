/*
Idea:
Compare filtered/ seen data 
We already have a sorted googe sheet that we could use to train the AI 
And also we have 2 unsorted data the post event and past event forms
//hide the unique code and let the AI figure out which even links to which 
and try to get an undersanding based on data
//well date is a major thing as well and also sometimes the date might be miss placed 
or missed written so we what are other ways to compare. Maybe who was assigned to event.

Can there be a pattern??
*/



//Imports
import fs from "node:fs";
import { json } from "node:stream/consumers";
import { URLSearchParams } from "node:url";

//Load the env file
loadDotEnv();

//Configurations from env file
const config = {
    loginUrl: requiredEnv(trimTrailingSlash(process.env.SF_LOGIN_URL)),
    clientId: requiredEnv("SF_CLIENT_ID"),
    cientSecret: requiredENv("SF_CLIENT_SECRET"),
    apiversion: process.env.SF_API_VERSION || "v60.0"
};

//constant variables 
//tokens
const token = await getClientCredentialsToken();
//accounts using salesforse query language
const accounts = await reunSoql(token, "Select Id, Name,  CreateDate From Account Order by CreateDate DESC LIMIT 5 ");

console.log(JSON.stringify({instance_url: token.instance_url,accounts}, null, 2));

//access tokens
async function getClientCredentialsToken(){
    //fetch token 
    const response = await fetch(`${config.loginUrl}/services/oauth2/token`,{
        metod : "POST",
        headers: {"Content-Type": "application/x-www.form-urlencoded"},
        body: new URLSearchParams({
            grant_type: "client_credentials",
            clientId: config.clientId,
            client_secret: config.client_secret
        }).toString()
    });

    //data from the response 
    const data = await readjson(response);

    if(!response.ok){
        throw new Error(`Client credentials token request failed: HTTP ${response.status}\n${JSON.stringify(data, null, 2)}`);
    }
    
    return data;

}


//access accounts
async function runSoql(token, soql){
    const response = await fetch(
        `${token.instance_url}/services/data/${config.apiVersion}/query?q=${encodeURIComponent(soql)}`,
        {
            headers: {
                Authorization: `${token.token_type || "Bearer"} ${token.access_token}`,
                Accept: "application/json"
            }
        }
    );

    const data = await readJson(response);
    if(!response.ok){
        throw new Error(`SOQL query failed: HTTP ${response.status}\n${JSON.stringify(data,null,2)}`);
    }

    return data;
}

//parse JSON values to readable text
async function readJson(response){
    const text = await response.text();
    try{
        return text ? JSON.parse(text): {};
    }catch{
        return{ raw : text};
    }
}

//load ENV Function 

function loadDotEnv(){
    if(!fs.existsSync(".env")) return;

    const lines = fs.readFileSync(".env", "utf8").split(/\r?\n/);

    for (const line of lines){
        const trimmed = line.trim();
        if(!trimmed || trimmed.startsWith("#")) continue;

        const index = trimmed.indexOf("=");
        if(index === -1 ) continue;

        const key = trimmed.slice(0,index).trim();
        let value= trimmed.slice(index + 1).trim();
        value = value.replace(/^['"]|['"]$/g, "");

        if(!process.env[key]) process.env[key] = value;
    }
}


//checks the required values in the env field 
function requiredEnv(name){
    const value = process.env[name];
    
    if(!value || value.includes("PASTE_")){
        throw new Error(`Missing ${name}`);
    
    }

    return value;
}

//trim values such as 
function trimTrailingSlash(value){
    return value.replace(/\/+$/,"");
}